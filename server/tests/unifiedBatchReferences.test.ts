import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import { readUnifiedPricingBatchReferences } from "../services/delegate-pricing-bundles/batch-references";
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite");
const open:any[]=[];
beforeEach(()=>vi.stubEnv("DELEGATE_PRICING_BUNDLE_APPROVALS_ENABLED","true"));
afterEach(()=>{open.splice(0).forEach(db=>db.close());vi.unstubAllEnvs();});
function fixture(){
 const memory=new DatabaseSync(":memory:");open.push(memory);
 memory.exec(`CREATE TABLE delegate_pricing_bundle_batches(bundleId INTEGER,purchaseOrderId INTEGER,pricingBatchId INTEGER);
 CREATE TABLE delegate_pricing_bundles(id INTEGER PRIMARY KEY,bundleNumber TEXT);
 CREATE TABLE delegate_pricing_bundle_approvals(bundleId INTEGER PRIMARY KEY,status TEXT);`);
 const queries:any[]=[],dialect=new MySqlDialect();
 const db={execute:async(s:any)=>{const q=dialect.sqlToQuery(s);queries.push(q);return [memory.prepare(q.sql).all(...q.params)];}};
 const add=(po:number,batch:number,bundle:number)=>{
  memory.prepare("INSERT OR IGNORE INTO delegate_pricing_bundles VALUES(?,?)").run(bundle,"DPB-"+bundle);
  memory.prepare("INSERT OR IGNORE INTO delegate_pricing_bundle_approvals VALUES(?,'pending_accounting')").run(bundle);
  memory.prepare("INSERT INTO delegate_pricing_bundle_batches VALUES(?,?,?)").run(bundle,po,batch);
 };
 return {memory,db,queries,add};
}
describe("authorized pricing-batch source references",()=>{
 it("anchors mixed own/foreign batch IDs to the authorized order and denies missing parents",async()=>{
  const f=fixture();f.add(10,1,50);f.add(11,2,60);
  expect([...await readUnifiedPricingBatchReferences(f.db,10,[1,2,1,999])]).toEqual([[1,{id:50,number:"DPB-50",status:"pending_accounting"}]]);
  expect((await readUnifiedPricingBatchReferences(f.db,99,[1,2])).size).toBe(0);
 });
 it("bounds queries by distinct 500-ID chunks and does not cache across requests",async()=>{
  const f=fixture();for(let id=1;id<=1001;id++)f.add(10,id,50);
  const ids=Array.from({length:1001},(_,i)=>i+1);
  expect((await readUnifiedPricingBatchReferences(f.db,10,[...ids,...ids])).size).toBe(1001);expect(f.queries).toHaveLength(3);
  expect(f.queries.every(q=>q.params.length<=501)).toBe(true);
  f.memory.exec("DELETE FROM delegate_pricing_bundle_batches WHERE pricingBatchId=1");
  expect((await readUnifiedPricingBatchReferences(f.db,10,[1])).size).toBe(0);
 });
 it("does not query for empty visible batches",async()=>{
  const f=fixture();expect((await readUnifiedPricingBatchReferences(f.db,10,[])).size).toBe(0);expect(f.queries).toEqual([]);
 });
 it("retains persisted unified references if the rollout flag is later disabled",async()=>{
  vi.stubEnv("DELEGATE_PRICING_BUNDLE_APPROVALS_ENABLED","false");const f=fixture();f.add(10,1,50);
  const db={execute:async(s:any)=>{const q=new MySqlDialect().sqlToQuery(s);return q.sql.includes('information_schema')?[[{TABLE_NAME:'delegate_pricing_bundle_approvals'}]]:f.db.execute(s);}};
  expect((await readUnifiedPricingBatchReferences(db,10,[1])).get(1)?.id).toBe(50);
 });
 it("propagates infrastructure failures instead of falling back to legacy approvals",async()=>{
  await expect(readUnifiedPricingBatchReferences({execute:async()=>{throw Error('unavailable');}},10,[1])).rejects.toThrow('unavailable');
 });
});
