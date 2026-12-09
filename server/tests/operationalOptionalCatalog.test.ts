import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { preparedCreateSchema } from "../../shared/operational-dispatch";
import { assertOperationalInventoryIdentity } from "../services/operational-issues/replacement";
import { loadOperationalStock } from "../services/operational-issues/stock-procurement";
import { assertInventoryOperationalUnreserved, createInventoryOperational } from "../services/operational-issues/inventory-identity";
vi.mock("../services/purchase-specification-guards", () => ({
  loadEmergencyHolds: async () => new Set(),
  specificationAvailableSql: (_:unknown,_i:unknown,quantity:unknown) => quantity,
}));
const dialect = new MySqlDialect();
const line = { id:41,orderId:2,inventoryId:7,catalogItemId:null,itemName:"لمبة",unit:"حبة",quantity:2,issuedQuantity:0 };
const body = {warehouseId:3,reason:"تشغيل",operationKey:"attempt",items:[{inventoryId:7,source:"inventory",quantity:2,unit:"حبة",siteId:1,sectionId:2,collectorId:5}]};
function creationFixture() {
  let state:any={orders:[],items:[],audits:[]};
  const flags={failAudit:false,active:true,unit:"حبة",reserved:false};
  const tx={execute:async (statement:any) => {
    const {sql:q,params:p}=dialect.sqlToQuery(statement);
    if(q.includes("information_schema.COLUMNS"))return [[{COLUMN_NAME:"inventoryId",IS_NULLABLE:"YES"},{COLUMN_NAME:"catalogItemId",IS_NULLABLE:"YES"}]];
    if(q.includes("information_schema.TABLES"))return [[]];
    if(q.startsWith("SELECT id,role,isActive FROM users"))return [[{id:1,role:"admin",isActive:flags.active?1:0}]];
    if(q.includes("FROM operational_issue_orders WHERE operationKey"))return [state.orders.filter((o:any)=>o.operationKey===p[0]&&o.createdById===p[1])];
    if(q.includes("SELECT id,nameAr,nameEn FROM warehouses"))return [[{id:3,nameAr:"مخزن"}]];
    if(q.includes("FROM sections s INNER JOIN sites"))return [[{id:2,siteId:1,name:"قسم",siteName:"موقع"}]];
    if(q.startsWith("SELECT id,name FROM users"))return [[{id:5,name:"فني"}]];
    if(q.startsWith("SELECT id,itemName"))return [[{id:7,itemName:"لمبة",unit:flags.unit}]];
    if(q.startsWith("SELECT DISTINCT b.inventoryId"))return [flags.reserved?[{inventoryId:7}]:[]];
    if(q.includes("FROM inventory i INNER JOIN warehouses"))return [[{id:7,linkedItemId:null,quantity:2,unit:flags.unit,warehouseId:3,warehouseNameAr:"مخزن"}]];
    if(q.includes("FROM inventory_lot_balances b"))return [[{inventoryId:7,lotId:10,catalogItemId:null,quantity:2,remainingQuantity:2,trackingToken:"A",issueUnit:flags.unit,issueUnitCost:3,specificationAvailableQuantity:2}]];
    if(q.startsWith("INSERT INTO operational_issue_orders")){state.orders.push({id:1,createdById:p[0],operationKey:p[5],requestFingerprint:p[6]});return [{insertId:1}];}
    if(q.startsWith("UPDATE operational_issue_orders SET orderNumber")){state.orders[0].orderNumber=p[0];return [{affectedRows:1}];}
    if(q.startsWith("INSERT INTO operational_issue_items")){state.items.push(p);return [{insertId:1}];}
    if(q.startsWith("INSERT INTO audit_logs")){if(flags.failAudit)throw Error("audit failed");state.audits.push(p);return [{insertId:1}];}
    throw Error(q);
  }};
  const database={...tx,transaction:async(work:(tx:any)=>Promise<any>)=>{const before=structuredClone(state);try{return await work(tx);}catch(e){state=before;throw e;}}};
  return {ports:{database:async()=>database} as any,flags,state:()=>state};
}
describe("Operational stock identity without Catalog", () => {
  it("accepts an actual inventory reference and rejects missing/dual identities", () => {
    expect(preparedCreateSchema.safeParse(body).success).toBe(true);
    expect(preparedCreateSchema.safeParse({...body,items:[{...body.items[0],inventoryId:undefined}]}).success).toBe(false);
    expect(preparedCreateSchema.safeParse({...body,items:[{...body.items[0],catalogItemId:7}]}).success).toBe(false);
    expect(preparedCreateSchema.safeParse({...body,items:[{...body.items[0],inventoryId:undefined,catalogItemId:12}]}).success).toBe(true);
  });
  it("resolves an exact inventory record, never another unlinked record with the same name", async () => {
    const calls:string[]=[];
    const tx={execute:async (query:any) => {
      const {sql:q}=dialect.sqlToQuery(query);calls.push(q);
      if(q.includes("information_schema.TABLES"))return [[]];
      if(q.includes("FROM inventory i INNER JOIN warehouses"))return [[
        {id:7,linkedItemId:null,quantity:2,unit:"حبة",warehouseId:3,warehouseNameAr:"مخزن"},
        {id:8,linkedItemId:null,quantity:8,unit:"حبة",warehouseId:3,warehouseNameAr:"مخزن"},
      ]];
      if(q.includes("FROM inventory_lot_balances b"))return [[
        {inventoryId:7,lotId:10,catalogItemId:null,quantity:2,remainingQuantity:2,trackingToken:"A",issueUnit:"حبة",issueUnitCost:3,specificationAvailableQuantity:2},
        {inventoryId:8,lotId:11,catalogItemId:null,quantity:8,remainingQuantity:8,trackingToken:"B",issueUnit:"حبة",issueUnitCost:3,specificationAvailableQuantity:8},
      ]];
      throw Error(q);
    }};
    const [stock]=await loadOperationalStock(tx,[line],true,3);
    expect(stock.totalQuantity).toBe(2);
    expect(stock.lots.map(l=>l.inventoryId)).toEqual([7]);
    expect(stock.needsReview).toBe(false);
    expect(calls.some(q=>q.includes("FOR UPDATE"))).toBe(true);
    expect(calls.every(q=>!q.includes("FROM catalog_items"))).toBe(true);
  });
  it("allows only the original inventory leaf or a receipt explicitly sourced by this operational line", async () => {
    const execute=vi.fn(async(_query:any)=>[[]] as any);const tx={execute};
    await assertOperationalInventoryIdentity(tx,line,{inventoryId:7,lotTrackingToken:"A"});
    expect(execute).not.toHaveBeenCalled();
    await expect(assertOperationalInventoryIdentity(tx,line,{inventoryId:8,lotTrackingToken:"B"})).rejects.toThrow();
    execute.mockResolvedValueOnce([[{orderItemId:41}]] as any);
    await expect(assertOperationalInventoryIdentity(tx,line,{inventoryId:8,lotTrackingToken:"B"})).resolves.toBeUndefined();
    const query=dialect.sqlToQuery(execute.mock.calls.at(-1)![0] as any);
    expect(query.sql).toContain("k.orderItemId=?");expect(query.params).toContain(41);
    expect(query.sql).toContain("b.inventoryId=?");expect(query.sql).toContain("j.purchaseOrderId=k.purchaseOrderId");
  });
  it("rejects inventory reserved for another work item before a stock write", async () => {
    const tx={execute:vi.fn(async(_query:any)=>[[{inventoryId:7}]] as any)};
    await expect(assertInventoryOperationalUnreserved(tx,[7])).rejects.toThrow("مرتبط ببلاغ أو مهمة");
    const query=dialect.sqlToQuery(tx.execute.mock.calls[0][0] as any);
    expect(query.sql).toContain("ticket_material_supply_links");expect(query.sql).toContain("pmv2_material_purchase_links");
  });
  it("refuses a catalog reference on the inventory creation path", async () => {
    const database=vi.fn();
    await expect(createInventoryOperational({database} as any,{id:1,role:"admin",isActive:1}, {...body,items:[{...body.items[0],catalogItemId:12}]} as any)).rejects.toThrow("دون مرجع كتالوج");
    expect(database).not.toHaveBeenCalled();
  });
  it("loads a replacement from exact approved lot balances and excludes same-unit stock in the same inventory record",async()=>{
    const calls:string[]=[];
    const tx={execute:async(query:any)=>{
      const {sql:q,params:p}=dialect.sqlToQuery(query);calls.push(q);
      if(q.startsWith("SELECT b.inventoryId,b.lotId FROM inventory_lot_balances")){
        expect(p).toEqual([90]);return [[{inventoryId:900,lotId:90}]];
      }
      if(q.includes("FROM inventory i INNER JOIN warehouses"))return [[{id:900,linkedItemId:null,quantity:10,unit:"set",warehouseId:3,warehouseNameAr:"مخزن"}]];
      if(q.includes("FROM inventory_lot_balances b"))return [[
        {inventoryId:900,lotId:90,catalogItemId:null,quantity:6,remainingQuantity:6,trackingToken:"approved",issueUnit:"set",issueUnitCost:3,specificationAvailableQuantity:6},
        {inventoryId:900,lotId:99,catalogItemId:null,quantity:4,remainingQuantity:4,trackingToken:"unrelated",issueUnit:"set",issueUnitCost:3,specificationAvailableQuantity:4},
      ]];
      throw Error(q);
    }};
    const [stock]=await loadOperationalStock(tx,[{...line,id:-20,inventoryId:undefined,stockLotIds:[90],unit:"set"}],true,3);
    expect(stock.totalQuantity).toBe(6);expect(stock.lots.map(l=>l.lotId)).toEqual([90]);expect(stock.needsReview).toBe(false);
    expect(calls.every(q=>!q.includes("FROM catalog_items"))).toBe(true);
  });
  it("persists a real inventory identity and replays only the same idempotent request",async()=>{
    const f=creationFixture(),actor={id:1,role:"admin",isActive:1};
    const first=await createInventoryOperational(f.ports,actor,body as any);
    expect(f.state().items).toHaveLength(1);
    expect(f.state().items[0][1]).toBe(7);
    expect(f.state().items[0][2]).toBe("لمبة");
    expect(await createInventoryOperational(f.ports,actor,body as any)).toEqual(first);
    expect(f.state().items).toHaveLength(1);
    await expect(createInventoryOperational(f.ports,actor,{...body,reason:"different"} as any)).rejects.toThrow();
  });
  it("rolls the entire creation back when audit fails",async()=>{
    const f=creationFixture();f.flags.failAudit=true;
    await expect(createInventoryOperational(f.ports,{id:1,role:"admin",isActive:1},body as any)).rejects.toThrow("audit failed");
    expect(f.state().orders).toEqual([]);expect(f.state().items).toEqual([]);
  });
  it.each(["inactive","unit","reserved"])("rejects %s changes at the operation boundary",async(change)=>{
    const f=creationFixture();
    if(change==="inactive")f.flags.active=false;if(change==="unit")f.flags.unit="كرتون";if(change==="reserved")f.flags.reserved=true;
    await expect(createInventoryOperational(f.ports,{id:1,role:"admin",isActive:1},body as any)).rejects.toThrow();
    expect(f.state().orders).toEqual([]);expect(f.state().items).toEqual([]);
  });
});
