import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { router, protectedProcedure } from "../_core/trpc";
import { createSystemUsageRouter } from "../routers/system-usage.router";
import { APP_ROLE } from "../../shared/roles";
import { isObserverReadScope } from "../_core/authz/observer-read-scope";
const ports={record:vi.fn(),summary:vi.fn(),timeline:vi.fn()};
const api=router({systemUsage:createSystemUsageRouter(ports)});
const actor=(role="admin",isActive=1)=>({id:7,role,isActive});
const context=(role="admin",isActive=1,projected=false):any=>{const actual=actor(role,isActive);return{user:projected?{...actual,role:"admin"}:actual,authenticatedUser:actual,req:{headers:{}},res:{}};};
const call=(role="admin",isActive=1,projected=false)=>api.createCaller(context(role,isActive,projected)).systemUsage;
const input=()=>({events:[{eventId:randomUUID(),kind:"page" as const,path:"/tickets",title:"البلاغات"}]});
const day="2026-12-01";
beforeEach(()=>{
 vi.stubEnv("SYSTEM_USAGE_TRACKING_ENABLED","false");vi.clearAllMocks();
 ports.record.mockResolvedValue({enabled:true,accepted:1});
 ports.summary.mockResolvedValue({enabled:true,day,generatedAt:"2026-12-01T08:00:00.000Z",rows:[],total:0,page:1,pageSize:20});
 ports.timeline.mockResolvedValue({enabled:true,day,generatedAt:"2026-12-01T08:00:00.000Z",rows:[],total:0,page:1,pageSize:50});
});
afterEach(()=>vi.unstubAllEnvs());
describe("System usage exact server capabilities",()=>{
 it.each(Object.values(APP_ROLE))("permits active %s to record its own UI metadata only",async role=>{
   const data=input();await expect(call(role,1,true).record(data)).resolves.toEqual({enabled:true,accepted:1});
   expect(ports.record).toHaveBeenCalledWith(actor(role),data);
   expect(ports.summary).not.toHaveBeenCalled();expect(ports.timeline).not.toHaveBeenCalled();
 });
 it.each(Object.values(APP_ROLE).filter(role=>role!=="owner"&&role!=="admin"))("denies %s administrative reports even with an admin display projection",async role=>{
   await expect(call(role,1,true).summary({day})).rejects.toMatchObject({code:"FORBIDDEN"});
   await expect(call(role,1,true).timeline({day})).rejects.toMatchObject({code:"FORBIDDEN"});
   expect(ports.summary).not.toHaveBeenCalled();expect(ports.timeline).not.toHaveBeenCalled();
 });
 it.each(["owner","admin"])("admits %s through the original identity and bounded defaults",async role=>{
   await call(role,1,true).summary({day});await call(role,1,true).timeline({day,userId:9});
   expect(ports.summary).toHaveBeenCalledWith(actor(role),{day,page:1,pageSize:20});
   expect(ports.timeline).toHaveBeenCalledWith(actor(role),{day,userId:9,page:1,pageSize:50});
 });
 it.each(["owner","admin","technician","observer","gate_security"])("rejects disabled %s for recording and reading",async role=>{
   await expect(call(role,0,true).record(input())).rejects.toMatchObject({code:"FORBIDDEN"});
   await expect(call(role,0,true).summary({day})).rejects.toMatchObject({code:"FORBIDDEN"});
   expect(ports.record).not.toHaveBeenCalled();expect(ports.summary).not.toHaveBeenCalled();
 });
 it("rejects anonymous recording before the recorder and does not apply observer SQL projection",async()=>{
   await expect(api.createCaller({user:null,req:{headers:{}},res:{}} as any).systemUsage.record(input())).rejects.toMatchObject({code:"UNAUTHORIZED"});
   ports.record.mockImplementation(async()=>{expect(isObserverReadScope()).toBe(false);return{enabled:true,accepted:1};});
   await call("observer",1,true).record(input());
   expect(ports.record.mock.calls[0][0].role).toBe("observer");
 });
 it("rejects client-selected user ids, fake server events and client timestamps",async()=>{
   for(const extra of [{userId:4},{kind:"operation"},{at:"2026-01-01T00:00:00Z"},{rpcPath:"tickets.update"}]){
     const data=input();Object.assign(data.events[0],extra);
     await expect(call().record(data as any)).rejects.toMatchObject({code:"BAD_REQUEST"});
   }
   expect(ports.record).not.toHaveBeenCalled();
 });
 it("validates pagination and exact calendar dates before any report work",async()=>{
   for(const invalid of [{day:"2026-02-30"},{day,pageSize:1000},{day,page:0}]) await expect(call().summary(invalid)).rejects.toMatchObject({code:"BAD_REQUEST"});
   await expect(call().timeline({day,pageSize:101})).rejects.toMatchObject({code:"BAD_REQUEST"});
   expect(ports.summary).not.toHaveBeenCalled();expect(ports.timeline).not.toHaveBeenCalled();
 });
 it("closes unknown future RPCs instead of treating the namespace as a general grant",async()=>{
   const write=vi.fn();const future=router({systemUsage:router({unknown:protectedProcedure.query(()=>write())})});
   for(const role of ["owner","admin","user","observer"]){
     await expect(future.createCaller(context(role,1,true)).systemUsage.unknown()).rejects.toMatchObject({code:"FORBIDDEN"});
   }
   expect(write).not.toHaveBeenCalled();
 });
});
