// Run locally with DATABASE_URL supplied by the operator. Preview is read-only.
// Apply only the reviewed plan: node tools/role-consolidation/migrate.mjs --apply --plan=output/role-merge/plan.json
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import ts from 'typescript';

const source=fs.readFileSync(new URL('../../shared/role-consolidation.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {ROLE_CONSOLIDATION}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const apply=process.argv.includes('--apply');
const planPath=path.resolve(process.argv.find(a=>a.startsWith('--plan='))?.slice(7)||'output/role-merge/plan.json');
const url=new URL(process.env.DATABASE_URL||'missing://database');
assert.equal(url.protocol,'mysql:');assert.equal(url.hostname,'gateway01.ap-southeast-1.prod.aws.tidbcloud.com');assert.equal(url.pathname,'/cmms');assert.equal(url.port,'4000');
const c=await mysql.createConnection({host:url.hostname,port:4000,user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:'cmms',ssl:{rejectUnauthorized:true},multipleStatements:false,dateStrings:true});
const digest=rows=>crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const identity=rows=>rows.map(({role,updatedAt,lastSignedIn,...u})=>u);
try {
 await c.beginTransaction();
 const [before]=await c.query(`SELECT * FROM users ORDER BY id${apply?' FOR UPDATE':''}`);
 const plan=before.filter(u=>Object.hasOwn(ROLE_CONSOLIDATION,u.role)).map(u=>({id:u.id,username:u.username,isActive:u.isActive,before:u.role,after:ROLE_CONSOLIDATION[u.role]}));
 const [sla]=await c.query('SELECT roleKey FROM pmv2_sla_rules');
 assert.ok(!sla.some(r=>Object.hasOwn(ROLE_CONSOLIDATION,r.roleKey)),'Legacy SLA configuration needs explicit reconciliation before migration');
 const [tables]=await c.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
 const record={database:'cmms',mapping:ROLE_CONSOLIDATION,plan};
 if(!apply){
  await c.rollback();fs.mkdirSync(path.dirname(planPath),{recursive:true});fs.writeFileSync(planPath,JSON.stringify(record,null,2));
  console.log(JSON.stringify({mode:'preview',changedUsers:plan.length,planPath,groups:plan.reduce((a,u)=>(a[u.after]=(a[u.after]||0)+1,a),{})}));
 }else{
  assert.deepEqual(record,JSON.parse(fs.readFileSync(planPath,'utf8')),'User roles changed since preview; regenerate and review the plan');
  const backup=path.join(path.dirname(planPath),`roles-before-${Date.now()}.json`);
  fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),...record,users:before.map(({id,username,role,isActive})=>({id,username,role,isActive}))},null,2),{flag:'wx'});
  for(const u of plan){
   const [r]=await c.execute('UPDATE users SET role=?,updatedAt=updatedAt WHERE id=? AND role=? AND isActive=?',[u.after,u.id,u.before,u.isActive]);assert.equal(r.affectedRows,1);
   await c.execute("INSERT INTO audit_logs (userId,action,entityType,entityId,oldValues,newValues,userAgent) VALUES (NULL,'customer_role_consolidation','user',?,?,?,'authorized-local-migration/role-consolidation-v1')",[u.id,JSON.stringify({role:u.before}),JSON.stringify({role:u.after})]);
  }
  const [after]=await c.query('SELECT * FROM users ORDER BY id');
  assert.equal(digest(identity(after)),digest(identity(before)),'User identity, login, password or activation changed');
  assert.deepEqual(after.map(u=>({id:u.id,role:u.role})),before.map(u=>({id:u.id,role:ROLE_CONSOLIDATION[u.role]||u.role})));
  const [afterTables]=await c.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');assert.deepEqual(afterTables,tables);
  const [roles]=await c.query('SELECT role,isActive,COUNT(*) count FROM users GROUP BY role,isActive ORDER BY role,isActive');
  await c.commit();
  const result={at:new Date().toISOString(),database:'cmms',committed:true,changedUsers:plan.length,identityUnchanged:true,tablesUnchanged:true,tableCount:tables.length,backup,roles};
  fs.writeFileSync(path.join(path.dirname(planPath),'database-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }
}catch(error){await c.rollback();console.error(JSON.stringify({failed:true,message:error.message}));process.exitCode=1;}finally{await c.end()}
