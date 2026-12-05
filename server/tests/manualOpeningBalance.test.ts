import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const f=vi.hoisted(()=>({db:null as any,state:null as any,fail:false}));
vi.mock("../_core/db/client",()=>({getDb:async()=>f.db}));
vi.mock("../_core/db/warehouse-receipts",()=>({getNextInventoryCode:async()=>`INV-${f.state.inventories.length+1}`}));
vi.mock("../_core/db/warehouse-returns",()=>({createInventoryItemV2:async(input:any)=>{const id=f.state.inventories.length+1;f.state.inventories.push({...input,id});return id;}}));
vi.mock("../_core/inventory-lots",()=>({isInventoryLotsEnabled:()=>true}));
import { stageManualOpeningBalance } from "../services/inventory/manual-opening-balance";
import { createOpeningBalanceTemplate, parseOpeningBalanceExcel, previewOpeningBalanceImport, commitOpeningBalanceImport } from "../services/inventory/openingBalanceBulkExcel.service";
const dialect=new MySqlDialect();
const input={operationId:1,warehouseId:2,itemName:"لمبة",unit:"حبة",quantity:3,cost:4,createdById:9,operationKey:"manual-1"};
beforeEach(()=>{
  vi.stubEnv("CATALOG_ENABLED","false");f.state={inventories:[],countItems:[]};f.fail=false;
  const tx:any={
    execute:async(query:any)=>{const {sql,params:p}=dialect.sqlToQuery(query);if(sql.includes("SELECT inventoryId,manualOpeningFingerprint"))return [f.state.countItems.filter((r:any)=>r.operationId===p[0]&&r.manualOpeningKey===p[1])];
      if(sql.startsWith("UPDATE inventory_count_items SET manualOpeningKey")){Object.assign(f.state.countItems.find((r:any)=>r.id===p[2]),{manualOpeningKey:p[0],manualOpeningFingerprint:p[1]});return [{affectedRows:1}];}return [[]];},
    insert:(table:any)=>({values:async(row:any)=>{if(f.fail)throw Error("staging failed");const id=f.state.countItems.length+1;f.state.countItems.push({...row,id});return [{insertId:id}];}}),
    select:()=>{let name="",p:any[]=[];const chain:any={from:(table:any)=>{name=getTableName(table);return chain;},leftJoin:()=>chain,where:(condition:any)=>{p=dialect.sqlToQuery(condition).params;return chain;},limit:async()=>{
      if(name==="inventory_count_operations")return [{id:1,operationNumber:"CNT-1",countType:"opening_balance",warehouseId:2,status:"in_progress",warehouseName:"مخزن"}];
      if(name==="inventory")return f.state.inventories.filter((i:any)=>i.id===p[0]);
      if(name==="inventory_count_items")return f.state.countItems.filter((i:any)=>i.operationId===p[0]&&i.inventoryId===p[1]);
      throw Error("Unexpected table read "+name);
    }};return chain;},
  };
  f.db={...tx,transaction:async(work:any)=>{const saved=structuredClone(f.state);try{return await work(tx);}catch(e){f.state=saved;throw e;}}};
});
afterEach(()=>vi.unstubAllEnvs());
async function file(rows:any[][]){const w=new ExcelJS.Workbook(),s=w.addWorksheet("Opening Stock");s.addRow(["اسم المادة","وحدة الصرف","الكمية الافتتاحية","تكلفة الوحدة","تاريخ الانتهاء"]);rows.forEach(r=>s.addRow(r));return Buffer.from(await w.xlsx.writeBuffer()).toString("base64");}
describe("Opening balance without Catalog",()=>{
  it("stages a zero-balance real inventory leaf, approved unit and count row only",async()=>{
    const result=await stageManualOpeningBalance(f.db,input);
    expect(result).toMatchObject({inventoryId:1,catalogItemId:null,openingBalancePending:true,replayed:false});
    expect(f.state.inventories[0]).toMatchObject({quantity:0,linkedItemId:undefined,averageCost:"4.0000",totalCostValue:"0.00",warehouseId:2,issueUnit:"حبة"});
    expect(f.state.countItems[0]).toMatchObject({systemQuantity:"0.000",countedQuantity:"3.000",unitSnapshot:"حبة"});
  });
  it("replays only the same key/body, and never merges independent materials by name",async()=>{
    const a=await stageManualOpeningBalance(f.db,input),b=await stageManualOpeningBalance(f.db,input);
    expect(a.inventoryId).toBe(b.inventoryId);expect(b.replayed).toBe(true);
    await expect(stageManualOpeningBalance(f.db,{...input,quantity:4})).rejects.toThrow("بيانات مختلفة");
    await stageManualOpeningBalance(f.db,{...input,operationKey:"manual-2"});
    expect(f.state.inventories).toHaveLength(2);
  });
  it.each([{unit:""},{itemName:""},{cost:-1},{quantity:0},{operationKey:""}])("rejects invalid manual input %j",async(patch)=>{
    await expect(stageManualOpeningBalance(f.db,{...input,...patch})).rejects.toThrow();expect(f.state.inventories).toHaveLength(0);
  });
  it("creates a manual template without reading or exposing catalog records",async()=>{
    const bytes=await createOpeningBalanceTemplate(),w=new ExcelJS.Workbook();await w.xlsx.load(bytes as any);
    expect(w.worksheets).toHaveLength(1);expect(w.worksheets[0].getRow(1).values).toContain("اسم المادة");expect(w.worksheets[0].getRow(1).values).toContain("وحدة الصرف");
  });
  it("parses and validates all manual rows with explicit unit and zero cost allowed",async()=>{
    const data=await file([["لمبة","حبة",2,0,"2027-01-01"]]);
    const parsed=await parseOpeningBalanceExcel(data);expect(parsed[0]).toMatchObject({manualName:"لمبة",manualUnit:"حبة",unitCost:0});
    const preview=await previewOpeningBalanceImport(1,data);expect(preview.valid).toBe(true);expect(preview.rows[0].catalogItemId).toBeNull();
  });
  it("imports atomically and replays the same file without duplicate leaves",async()=>{
    const data=await file([["لمبة","حبة",2,4,""]]);
    const first=await commitOpeningBalanceImport(1,data,9);expect(first.createdInventoryCount).toBe(1);
    const replay=await commitOpeningBalanceImport(1,data,9);expect(replay.createdInventoryCount).toBe(0);expect(f.state.inventories).toHaveLength(1);
    expect(f.state.inventories[0].quantity).toBe(0);
  });
  it("does not import any valid row when another row is invalid",async()=>{
    const data=await file([["لمبة","حبة",2,4,""],["سلك","",2,4,""]]);
    await expect(commitOpeningBalanceImport(1,data,9)).rejects.toThrow("تعذر اعتماد الاستيراد");expect(f.state.inventories).toHaveLength(0);
  });
  it("rolls inventory staging back if count-row insertion fails",async()=>{
    const data=await file([["لمبة","حبة",2,4,""]]);f.fail=true;
    await expect(commitOpeningBalanceImport(1,data,9)).rejects.toThrow("staging failed");expect(f.state.inventories).toHaveLength(0);
  });
});
