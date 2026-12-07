// Authorized cmms customer-label migration. Default: read-only preview.
// DATABASE_URL is supplied by the operator; credentials are never logged.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

const apply=process.argv.includes('--apply');
const url=new URL(process.env.DATABASE_URL || 'missing://database');
assert.equal(url.protocol,'mysql:');
assert.equal(url.hostname,'gateway01.ap-southeast-1.prod.aws.tidbcloud.com');
assert.equal(url.pathname,'/cmms');
const targets=[
 {id:18930055,username:'CEO',role:'executive_director',before:'الرئيس التنفيذي',after:'المدير العام',labels:{en:'General Manager',ur:'جنرل منیجر'}},
 {id:19230005,username:"CEO's House",role:'technician',before:'منزل المدير التنفيذي',after:'منزل المدير العام',labels:{en:"General Manager's House",ur:'جنرل منیجر کا گھر'}},
];
const c=await mysql.createConnection({host:url.hostname,port:4000,user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:'cmms',ssl:{rejectUnauthorized:true},multipleStatements:false,dateStrings:true});
const fields="id,name,username,role,isActive,SHA2(CONCAT_WS('|',COALESCE(passwordHash,''),openId,COALESCE(signatureUrl,'')),256) AS identityFingerprint";
try {
 await c.beginTransaction();
 const [users]=await c.query(`SELECT ${fields} FROM users WHERE id IN (?,?) ORDER BY id${apply?' FOR UPDATE':''}`,targets.map(t=>t.id));
 assert.equal(users.length,2);
 const [translations]=await c.query(`SELECT * FROM entity_translations WHERE entityType='USER' AND fieldName='name' AND entityId IN (?,?) ORDER BY id${apply?' FOR UPDATE':''}`,targets.map(t=>t.id));
 assert.equal(translations.length,4,'Unexpected translation scope; inspect before applying');
 for(const t of targets){
  const user=users.find(u=>u.id===t.id);
  assert.equal(user.username,t.username);assert.equal(user.role,t.role);assert.equal(user.isActive,1);
  assert.ok([t.before,t.after].includes(user.name),'User label changed concurrently');
  for(const lang of ['en','ur']){
   const rows=translations.filter(r=>r.entityId===t.id&&r.languageCode===lang);
   assert.equal(rows.length,1);assert.equal(rows[0].translationStatus,'completed');
  }
 }
 const plan=targets.map(t=>({id:t.id,name:t.after,translations:t.labels}));
 if(!apply){await c.rollback();console.log(JSON.stringify({mode:'preview',database:'cmms',plan}));}
 else {
  const dir=path.resolve('output/ryaheen-branding');fs.mkdirSync(dir,{recursive:true});
  const backup=path.join(dir,`labels-before-${Date.now()}.json`);
  fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),users:users.map(({identityFingerprint,...u})=>u),translations},null,2),{flag:'wx'});
  let changedUsers=0,changedTranslations=0;
  for(const t of targets){
   const old=users.find(u=>u.id===t.id);
   if(old.name!==t.after){const [r]=await c.execute('UPDATE users SET name=? WHERE id=? AND name=?',[t.after,t.id,old.name]);assert.equal(r.affectedRows,1);changedUsers++;}
   for(const et of translations.filter(r=>r.entityId===t.id)){
    const translated=t.labels[et.languageCode];
    if(et.translatedText===translated)continue;
    const hash=crypto.createHash('sha256').update(t.after).digest('hex').slice(0,16);
    const [job]=await c.execute("INSERT INTO translation_jobs (entityType,entityId,fieldName,sourceLanguage,targetLanguage,sourceText,translatedText,status,previousTextHash,completedAt) VALUES ('USER',?,'name','ar',?,?,?,'completed',?,NOW())",[t.id,et.languageCode,t.after,translated,hash]);
    const version=et.versionNumber+1;
    await c.execute("INSERT INTO translation_versions (entityTranslationId,versionNumber,translatedText,translationStatus,changeReason) VALUES (?,?,?,'completed','customer_rebrand')",[et.id,version,translated]);
    const [r]=await c.execute("UPDATE entity_translations SET translatedText=?,translationJobId=?,versionNumber=?,lastAttemptAt=NOW(),errorMessage=NULL WHERE id=? AND versionNumber=?",[translated,job.insertId,version,et.id,et.versionNumber]);
    assert.equal(r.affectedRows,1);changedTranslations++;
   }
  }
  const [after]=await c.query(`SELECT ${fields} FROM users WHERE id IN (?,?) ORDER BY id`,targets.map(t=>t.id));
  assert.deepEqual(after.map(({name,...u})=>u),users.map(({name,...u})=>u),'Identity, role or credentials changed');
  assert.deepEqual(after.map(u=>u.name),targets.map(t=>t.after));
  const [labels]=await c.query("SELECT entityId,languageCode,translatedText FROM entity_translations WHERE entityType='USER' AND fieldName='name' AND entityId IN (?,?) ORDER BY id",targets.map(t=>t.id));
  for(const row of labels)assert.equal(row.translatedText,targets.find(t=>t.id===row.entityId).labels[row.languageCode]);
  await c.commit();
  const result={at:new Date().toISOString(),database:'cmms',committed:true,changedUsers,changedTranslations,identityUnchanged:true,backup,users:after.map(({identityFingerprint,...u})=>u),translations:labels};
  fs.writeFileSync(path.join(dir,'database-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }
}catch(error){await c.rollback();console.error(JSON.stringify({failed:true,message:error.message}));process.exitCode=1;}finally{await c.end();}
