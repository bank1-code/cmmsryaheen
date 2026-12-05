import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { APP_ROLE } from "../../shared/roles";
import { systemUsageRpcAllowed, systemUsageDayWindow, systemUsageRecordInput, type SystemUsageActor } from "../../shared/system-usage";
import { createSystemUsageService, safeSystemUsagePath, safeSystemUsageText, safeSystemUsageReference } from "../services/system-usage/service";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const admin = { id: 1, role: "admin", isActive: 1 };
const day = "2026-12-01";
let memory: any, db: any, service: ReturnType<typeof createSystemUsageService>, queries: Array<{sql:string;params:any[]}>;
let time: number, onError: ReturnType<typeof vi.fn>, enabled: boolean;
const sample = (overrides: Record<string, unknown> = {}) => ({ eventId: randomUUID(), kind: "page" as const, path: "/tickets", title: "البلاغات", ...overrides });
function seedUser(id: number, role = "user", name = `Person ${String(id).padStart(5,"0")}`, isActive = 1) {
  memory.prepare("INSERT INTO users(id,name,username,role,isActive) VALUES(?,?,?,?,?)").run(id,name,`user${id}`,role,isActive);
}
function seedEvent(userId: number, at: string, kind = "page", overrides: Record<string, unknown> = {}) {
  const value: any = { eventId: randomUUID(), userId, roleSnapshot: "user", kind, source: kind === "operation" || kind === "login" ? "server" : "client", path: "/tickets", title: null, reference: null, rpcPath: kind === "operation" ? "tickets.update" : null, outcome: null, occurredAt: at, ...overrides };
  const keys = Object.keys(value);
  memory.prepare(`INSERT INTO system_usage_events(${keys.map(k=>`\`${k}\``).join(",")}) VALUES(${keys.map(()=>"?").join(",")})`).run(...keys.map(k=>value[k]));
}
const events = () => memory.prepare("SELECT * FROM system_usage_events ORDER BY id").all() as any[];
beforeEach(() => {
  time = Date.parse("2026-12-01T08:00:00.000Z"); enabled = true; onError = vi.fn(); queries = [];
  memory = new DatabaseSync(":memory:");
  memory.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,username TEXT,role TEXT,isActive INTEGER);
    CREATE TABLE system_usage_events(id INTEGER PRIMARY KEY AUTOINCREMENT,eventId TEXT NOT NULL,userId INTEGER,roleSnapshot TEXT,kind TEXT,source TEXT,path TEXT,title TEXT,reference TEXT,rpcPath TEXT,outcome TEXT,occurredAt TEXT,UNIQUE(userId,eventId));`);
  const dialect = new MySqlDialect();
  db = { execute: async (query: any) => {
    const raw = dialect.sqlToQuery(query); queries.push(raw);
    const statement = raw.sql.replace(/INSERT IGNORE/gi,"INSERT OR IGNORE");
    const prepared = memory.prepare(statement);
    if (/^\s*(SELECT|WITH)/i.test(statement)) return [prepared.all(...raw.params),[]];
    const result = prepared.run(...raw.params); return [{affectedRows:Number(result.changes),insertId:Number(result.lastInsertRowid)},[]];
  } };
  service = createSystemUsageService({ getDb: async()=>db, enabled:()=>enabled, now:()=>time, onError });
  seedUser(1,"admin","Admin"); seedUser(2,"owner","Owner"); seedUser(3,"user","User");
});
afterEach(async () => { await service.flush(); memory.close(); });

describe("System usage metadata and recording", () => {
  it("records only bounded client metadata using the server clock and current identity", async () => {
    expect(await service.record({id:3,role:"user",isActive:1},{events:[sample({title:"  فتح   بلاغ  "})]})).toEqual({enabled:true,accepted:1});
    expect(events()[0]).toMatchObject({userId:3,roleSnapshot:"user",kind:"page",source:"client",title:"فتح بلاغ",occurredAt:"2026-12-01 08:00:00.000",rpcPath:null});
  });
  it("deduplicates retries without blocking a different account's independent event", async () => {
    const input={events:[sample()]};
    expect((await service.record(admin,input)).accepted).toBe(1);
    expect((await service.record(admin,input)).accepted).toBe(0);
    expect((await service.record({id:2,role:"owner",isActive:1},input)).accepted).toBe(1);
    expect(events()).toHaveLength(2);
  });
  it("rejects forged identity, operation kinds, client timestamps and extra form payload fields", async () => {
    for (const value of [{...sample(),userId:2},{...sample(),kind:"operation"},{...sample(),at:"2026-01-01"},{...sample(),password:"fixture-only"}]) {
      expect(()=>systemUsageRecordInput.parse({events:[value]})).toThrow();
    }
    expect(queries).toHaveLength(0);
  });
  it("does not persist URL parameters, credential fragments or paths outside the current role", async () => {
    await service.record(admin,{events:[sample({title:"token=fixture-only",reference:"https://fixture.invalid/?key=example"})]});
    expect(events()[0]).toMatchObject({title:null,reference:null});
    seedUser(4,"technician");
    expect((await service.record({id:4,role:"technician",isActive:1},{events:[sample()]})).accepted).toBe(0);
    expect(safeSystemUsagePath("/tickets?token=example")).toBeNull();
    expect(safeSystemUsagePath("//fixture.invalid")).toBeNull();
    expect(safeSystemUsageText("Bearer: example")).toBeNull();
  });
  it("accepts only canonical document references and never arbitrary text", async () => {
    expect(safeSystemUsageReference("mt-2026-00795-01")).toBe("MT-2026-00795-01");
    expect(safeSystemUsageReference("search text from a form")).toBeNull();
    await service.record(admin,{events:[sample({reference:"untrusted arbitrary text"}),sample({reference:"PR-2026-300505"})]});
    expect(events().map(row=>row.reference)).toEqual([null,"PR-2026-300505"]);
  });
  it("permits the metadata recorder for the active observer without granting administrative reports", async () => {
    seedUser(4,"observer");
    expect((await service.record({id:4,role:"observer",isActive:1},{events:[sample()]})).accepted).toBe(1);
    await expect(service.summary({id:4,role:"observer",isActive:1},{day,page:1,pageSize:20})).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("rechecks missing, inactive and changed-role identities before recording", async () => {
    memory.exec("UPDATE users SET isActive=0 WHERE id=3");
    expect((await service.record({id:3,role:"user",isActive:1},{events:[sample()]})).accepted).toBe(0);
    expect((await service.record({id:999,role:"user",isActive:1},{events:[sample()]})).accepted).toBe(0);
    memory.exec("UPDATE users SET isActive=1,role='operator' WHERE id=3");
    expect((await service.record({id:3,role:"user",isActive:1},{events:[sample()]})).accepted).toBe(0);
    expect(events()).toHaveLength(0);
  });
  it("keeps feature-off recorders completely away from the database", async () => {
    const getDb=vi.fn(async()=>{throw Error("must not connect");});
    const off=createSystemUsageService({getDb,enabled:()=>false});
    expect(await off.record(admin,{events:[sample()]})).toEqual({enabled:false,accepted:0});
    off.recordLogin(admin);off.recordOperation(admin,{rpcPath:"tickets.update",outcome:"success"});await off.flush();
    expect(getDb).not.toHaveBeenCalled();
  });
  it("records login separately from actual actions without retaining account secrets or request values", async () => {
    service.recordLogin({...admin,passwordHash:"fixture-only-account-secret"} as any);
    service.recordOperation(admin,{rpcPath:"tickets.update",outcome:"success"});
    await service.flush();
    expect(events().map(row=>row.kind)).toEqual(["login","operation"]);
    expect(events()[1]).toMatchObject({source:"server",rpcPath:"tickets.update",path:"/tickets",reference:null,outcome:"success"});
    expect(JSON.stringify(queries)).not.toContain("fixture-only-account-secret");
  });
  it("ignores infrastructure/polling namespaces and malformed RPC names", async () => {
    for(const rpcPath of ["auth.me","systemUsage.record","notifications.markRead","translation.setLanguage","push.subscribe","audit.recordPwaUpdateDecision","ai.analyze","tickets.update?secret=example"]) service.recordOperation(admin,{rpcPath,outcome:"success"});
    await service.flush();expect(events()).toHaveLength(0);expect(queries).toHaveLength(0);
  });
  it("retains failure and not-completed outcomes without any raw error or business input", async () => {
    service.recordOperation(admin,{rpcPath:"inventory.deliver",outcome:"failure"});
    service.recordOperation(admin,{rpcPath:"externalMaintenance.handoverByWarehouse",outcome:"not_completed"});
    await service.flush();expect(events().map(row=>row.outcome)).toEqual(["failure","not_completed"]);
    expect(events().every(row=>row.title===null&&row.reference===null)).toBe(true);
  });
  it("bounds the asynchronous operation queue and writes current actors in batches", async () => {
    for(let i=0;i<300;i++)service.recordOperation(admin,{rpcPath:"tickets.update",outcome:"success"});
    await service.flush();expect(events()).toHaveLength(200);
    expect(onError).toHaveBeenCalledWith("system_usage_queue_full");
    expect(queries.filter(query=>/FROM users WHERE id IN/.test(query.sql))).toHaveLength(10);
    expect(queries.filter(query=>/^INSERT/.test(query.sql))).toHaveLength(10);
  });
  it("does not let telemetry storage failure reject business operations", async () => {
    db.execute=async()=>{throw Error("Failed query with a fixture secret");};
    expect(()=>service.recordOperation(admin,{rpcPath:"tickets.update",outcome:"success"})).not.toThrow();
    await service.flush();expect(onError).toHaveBeenCalledWith("system_usage_write_failed");
    await expect(service.record(admin,{events:[sample()]})).resolves.toEqual({enabled:true,accepted:0});
    expect(JSON.stringify(onError.mock.calls)).not.toContain("fixture secret");
  });
  it("limits only telemetry events and permits new activity in the next minute", async () => {
    for(let i=0;i<6;i++)expect((await service.record(admin,{events:Array.from({length:20},()=>sample())})).accepted).toBe(20);
    expect((await service.record(admin,{events:[sample()]})).accepted).toBe(0);
    time+=60000;expect((await service.record(admin,{events:[sample()]})).accepted).toBe(1);
  });
});

describe("System usage administrative reads", () => {
  it.each(Object.values(APP_ROLE).filter(role=>role!=="admin"&&role!=="owner"))("denies %s before touching report data",async role=>{
    await expect(service.summary({id:3,role,isActive:1},{day,page:1,pageSize:20})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(service.timeline({id:3,role,isActive:1},{day,page:1,pageSize:50})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(queries).toHaveLength(0);
  });
  it("rechecks current owner/admin activity and role independently on every request",async()=>{
    await service.summary(admin,{day,page:1,pageSize:20});
    memory.exec("UPDATE users SET role='user' WHERE id=1");
    await expect(service.summary(admin,{day,page:1,pageSize:20})).rejects.toMatchObject({code:"FORBIDDEN"});
    memory.exec("UPDATE users SET role='admin',isActive=0 WHERE id=1");
    await expect(service.timeline(admin,{day,page:1,pageSize:50})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(service.summary({id:999,role:"owner",isActive:1},{day,page:1,pageSize:20})).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("keeps login and actual usage separate and includes users who have not entered",async()=>{
    seedEvent(3,"2026-12-01 05:00:00.000","login");seedEvent(3,"2026-12-01 05:03:00.000","page");seedEvent(3,"2026-12-01 05:10:00.000","operation");
    const result=await service.summary(admin,{day,page:1,pageSize:20});
    expect(result.total).toBe(3);
    expect(result.rows.find(row=>row.userId===3)).toMatchObject({firstLoginAt:"2026-12-01T05:00:00.000Z",firstActivityAt:"2026-12-01T05:03:00.000Z",lastActivityAt:"2026-12-01T05:10:00.000Z",lastEvent:{kind:"operation",at:"2026-12-01T05:10:00.000Z"}});
    expect(result.rows.find(row=>row.userId===2)).toMatchObject({firstLoginAt:null,firstActivityAt:null,lastActivityAt:null,lastEvent:null});
  });
  it("projects persisted UTC dates as strings and remains independent of the driver host timezone",async()=>{
    seedEvent(3,"2026-12-01 00:00:00.123","login");
    seedEvent(3,"2026-12-01 05:03:00.456","operation");
    try {
      for(const zone of ["UTC","Asia/Riyadh","America/Los_Angeles"]){
        vi.stubEnv("TZ",zone);
        const result=await service.summary(admin,{day,page:1,pageSize:20});
        expect(result.rows.find(row=>row.userId===3)).toMatchObject({firstLoginAt:"2026-12-01T00:00:00.123Z",firstActivityAt:"2026-12-01T05:03:00.456Z",lastActivityAt:"2026-12-01T05:03:00.456Z",lastEvent:{at:"2026-12-01T05:03:00.456Z"}});
        expect((await service.timeline(admin,{day,userId:3,page:1,pageSize:50})).rows[0].at).toBe("2026-12-01T05:03:00.456Z");
      }
    } finally { vi.unstubAllEnvs(); }
    const aggregate=queries.find(query=>query.sql.includes("GROUP BY userId"))!.sql;
    expect(aggregate).toContain("CAST(MIN(CASE WHEN kind='login' THEN occurredAt END) AS CHAR) AS firstLoginAt");
    expect(aggregate).toContain("CAST(MIN(CASE WHEN kind<>'login' THEN occurredAt END) AS CHAR) AS firstActivityAt");
    expect(aggregate).toContain("CAST(MAX(CASE WHEN kind<>'login' THEN occurredAt END) AS CHAR) AS lastActivityAt");
    for(const query of queries.filter(value=>value.sql.includes("e.rpcPath,e.outcome"))) expect(query.sql).toContain("CAST(e.occurredAt AS CHAR) AS occurredAt");
  });
  it("does not let a later device login replace the last actual action or imply activity",async()=>{
    seedEvent(3,"2026-12-01 08:00:00.000","login");
    seedEvent(3,"2026-12-01 08:05:00.000","operation");
    seedEvent(3,"2026-12-01 09:00:00.000","login");
    seedEvent(2,"2026-12-01 09:10:00.000","login");
    const result=await service.summary(admin,{day,page:1,pageSize:20});
    expect(result.rows.find(row=>row.userId===3)).toMatchObject({firstLoginAt:"2026-12-01T08:00:00.000Z",lastActivityAt:"2026-12-01T08:05:00.000Z",lastEvent:{kind:"operation",at:"2026-12-01T08:05:00.000Z"}});
    expect(result.rows.find(row=>row.userId===2)).toMatchObject({firstLoginAt:"2026-12-01T09:10:00.000Z",firstActivityAt:null,lastActivityAt:null,lastEvent:null});
  });
  it("uses the exact 03:00 Riyadh boundary and resolves ties by the event id",async()=>{
    expect(systemUsageDayWindow(day)).toEqual({startMs:Date.parse("2026-12-01T00:00:00.000Z"),endMs:Date.parse("2026-12-02T00:00:00.000Z")});
    seedEvent(3,"2026-11-30 23:59:59.999","login");seedEvent(3,"2026-12-01 00:00:00.000","login");seedEvent(3,"2026-12-01 23:59:59.999","page");seedEvent(3,"2026-12-01 23:59:59.999","dialog");seedEvent(3,"2026-12-02 00:00:00.000","operation");
    const result=await service.summary(admin,{day,page:1,pageSize:20});
    expect(result.rows.find(row=>row.userId===3)).toMatchObject({firstLoginAt:"2026-12-01T00:00:00.000Z",lastEvent:{kind:"dialog"}});
    expect((await service.timeline(admin,{day,userId:3,page:1,pageSize:50})).total).toBe(3);
  });
  it("paginates users before activity enrichment and keeps query count independent of the list size",async()=>{
    for(let id=10;id<1110;id++){seedUser(id);if(id<60)seedEvent(id,"2026-12-01 08:00:00.000");}
    queries.length=0;const first=await service.summary(admin,{day,search:"Person",page:1,pageSize:20});
    expect(first.total).toBe(1100);expect(first.rows).toHaveLength(20);expect(queries).toHaveLength(5);
    expect(queries[2].sql).toContain("LIMIT ? OFFSET ?");
    expect(queries[3].params.filter(value=>typeof value==="number")).toHaveLength(20);
    queries.length=0;const second=await service.summary(admin,{day,search:"Person",page:2,pageSize:50});
    expect(second.rows).toHaveLength(50);expect(queries).toHaveLength(5);
    expect(queries[3].params.filter(value=>typeof value==="number")).toHaveLength(50);
  });
  it("filters the timeline before pagination and never exposes missing-parent events",async()=>{
    seedEvent(3,"2026-12-01 08:00:00.000","dialog",{title:"تسليم الأصل"});seedEvent(3,"2026-12-01 09:00:00.000","page");seedEvent(999,"2026-12-01 10:00:00.000","page");
    const all=await service.timeline(admin,{day,page:1,pageSize:1});expect(all.total).toBe(2);expect(all.rows).toHaveLength(1);expect(all.rows[0].at).toBe("2026-12-01T09:00:00.000Z");expect(queries).toHaveLength(3);
    const match=await service.timeline(admin,{day,userId:3,search:"تسليم",page:1,pageSize:50});expect(match.total).toBe(1);expect(match.rows[0].title).toBe("تسليم الأصل");
  });
  it("shows the role recorded at the historical action while the summary uses the current role",async()=>{
    seedEvent(3,"2026-12-01 08:00:00.000","operation",{roleSnapshot:"user"});
    memory.exec("UPDATE users SET role='warehouse' WHERE id=3");
    expect((await service.timeline(admin,{day,userId:3,page:1,pageSize:50})).rows[0].role).toBe("user");
    expect((await service.summary(admin,{day,page:1,pageSize:20})).rows.find(row=>row.userId===3)?.role).toBe("warehouse");
  });
  it("returns an explicit disabled status without reading the activity table",async()=>{
    enabled=false;
    expect(await service.summary(admin,{day,page:1,pageSize:20})).toMatchObject({enabled:false,rows:[],total:0});
    expect(await service.timeline(admin,{day,page:1,pageSize:50})).toMatchObject({enabled:false,rows:[],total:0});
    expect(queries.every(query=>!query.sql.includes("system_usage_events"))).toBe(true);
  });
  it("also masks connection dependency exceptions before any report SQL",async()=>{
    const failing=createSystemUsageService({getDb:async()=>{throw Error("fixture connection credential");},enabled:()=>true});
    await expect(failing.timeline(admin,{day,page:1,pageSize:50})).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR",message:"تعذر تحميل متابعة استخدام النظام. يرجى المحاولة مجددًا"});
  });
  it("reports infrastructure failures with a generic message and no SQL or secret",async()=>{
    db.execute=async()=>{throw Error("SELECT fixture_secret FROM users");};
    await expect(service.summary(admin,{day,page:1,pageSize:20})).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR",message:"تعذر تحميل متابعة استخدام النظام. يرجى المحاولة مجددًا"});
  });
});

describe("System usage central capability contract",()=>{
  it.each(Object.values(APP_ROLE))("allows only own-metadata recording for active %s",role=>{
    const actor={id:1,role,isActive:1};expect(systemUsageRpcAllowed(actor,"mutation","systemUsage.record")).toBe(true);
    for(const path of ["systemUsage.summary","systemUsage.timeline"])expect(systemUsageRpcAllowed(actor,"query",path)).toBe(role==="owner"||role==="admin");
    expect(systemUsageRpcAllowed(actor,"query","systemUsage.record")).toBe(false);
    expect(systemUsageRpcAllowed(actor,"mutation","systemUsage.summary")).toBe(false);
    expect(systemUsageRpcAllowed(actor,"mutation","systemUsage.unknown")).toBe(false);
  });
  it("rejects disabled/missing identities and never treats a display projection as the original actor",()=>{
    for(const actor of [null,undefined,{...admin,isActive:0},{...admin,id:0}])expect(systemUsageRpcAllowed(actor,"mutation","systemUsage.record")).toBe(false);
    expect(systemUsageRpcAllowed({id:3,role:"observer",isActive:1},"query","systemUsage.summary")).toBe(false);
  });
});
