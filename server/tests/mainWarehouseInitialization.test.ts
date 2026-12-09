import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it } from "vitest";
import { initializeMainWarehouse } from "../services/main-warehouse-initialization";
const {DatabaseSync} = createRequire(import.meta.url)("node:sqlite");
const open: any[] = [];
afterEach(() => open.splice(0).forEach(db => db.close()));
function fixture() {
  const memory = new DatabaseSync(":memory:"); open.push(memory);
  memory.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,isActive INTEGER);
    INSERT INTO users VALUES(1,'owner',1),(2,'admin',1),(3,'warehouse',1);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT,nameAr TEXT,nameEn TEXT,type TEXT,isActive INTEGER);
    CREATE TABLE audit_logs(userId INTEGER,action TEXT,entityType TEXT,entityId INTEGER,newValues TEXT);`);
  const dialect = new MySqlDialect(), queries: string[] = [];
  let serial = Promise.resolve();
  const port = {transaction<T>(work: (tx:any)=>Promise<T>):Promise<T> {
    const result = serial.then(async()=>{
      memory.exec("BEGIN");
      try {
        const value=await work({execute:async(statement:any)=>{
          const q=dialect.sqlToQuery(statement);queries.push(q.sql);
          const text=q.sql.replace(/ FOR UPDATE\b/g,"");
          if(/^SELECT/.test(text))return [memory.prepare(text).all(...q.params)];
          const r=memory.prepare(text).run(...q.params);return [{insertId:Number(r.lastInsertRowid),affectedRows:Number(r.changes)}];
        }});memory.exec("COMMIT");return value;
      }catch(error){memory.exec("ROLLBACK");throw error;}
    });serial=result.then(()=>{},()=>{});return result;
  }};
  return {memory,queries,port,run:(role="owner",id=1)=>initializeMainWarehouse({id,role},port)};
}
describe("main warehouse setup on a prepared delivery database",()=>{
  it("creates an active general warehouse and its audit atomically, independent of catalog data",async()=>{
    const f=fixture();expect(await f.run()).toEqual({id:1,created:true});
    expect(f.memory.prepare("SELECT code,nameAr,type,isActive FROM warehouses").get()).toMatchObject({code:"MAIN",nameAr:"المستودع العام",type:"main",isActive:1});
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM audit_logs").get().n).toBe(1);
    expect(f.queries[0]).toContain("ORDER BY id FOR UPDATE");
  });
  it("returns the existing main on retries and concurrent owner/admin requests",async()=>{
    const f=fixture();const results=await Promise.all([f.run(),f.run("admin",2)]);
    expect(results).toEqual([{id:1,created:true},{id:1,created:false}]);
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM warehouses").get().n).toBe(1);
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM audit_logs").get().n).toBe(1);
  });
  it.each(["warehouse","technician","maintenance_manager","purchase_manager","senior_management","observer"])("denies %s before database access",async role=>{
    const f=fixture();await expect(f.run(role,3)).rejects.toMatchObject({code:"FORBIDDEN"});expect(f.queries).toEqual([]);
  });
  it.each(["UPDATE users SET role='warehouse' WHERE id=1","UPDATE users SET isActive=0 WHERE id=1","DELETE FROM users WHERE id=1"])("rechecks current identity: %s",async mutation=>{
    const f=fixture();f.memory.exec(mutation);await expect(f.run()).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM warehouses").get().n).toBe(0);
  });
  it.each(["('OLD','main',0)","('MAIN','branch',1)"])("does not silently replace or reactivate prior setup %s",async values=>{
    const f=fixture();f.memory.exec(`INSERT INTO warehouses(code,type,isActive) VALUES${values}`);
    await expect(f.run()).rejects.toMatchObject({code:"CONFLICT"});expect(f.memory.prepare("SELECT COUNT(*) AS n FROM warehouses").get().n).toBe(1);
  });
  it("rolls back warehouse creation when its audit cannot be written",async()=>{
    const f=fixture();f.memory.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
    await expect(f.run()).rejects.toThrow("audit unavailable");expect(f.memory.prepare("SELECT COUNT(*) AS n FROM warehouses").get().n).toBe(0);
    f.memory.exec("DROP TRIGGER fail_audit");expect(await f.run()).toMatchObject({created:true});
  });
});
