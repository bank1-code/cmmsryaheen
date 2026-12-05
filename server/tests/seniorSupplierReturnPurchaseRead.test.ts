import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { listSupplierReturns, readSeniorSupplierReturnPurchaseItems } from "../supplier-return-followup/runtime";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const dialect = new MySqlDialect();
let memory: any;
let calls: Array<{ sql: string; params: any[] }>;
let port: any;
let databaseName: string;
beforeEach(() => {
  memory = new DatabaseSync(":memory:"); calls = []; databaseName = "copycmms2";
  memory.function("DATABASE", () => databaseName);
  memory.function("CONCAT", { varargs: true }, (...values: unknown[]) => values.join(""));
  memory.function("GREATEST", { varargs: true }, (...values: number[]) => Math.max(...values));
  memory.exec(`
    CREATE TABLE users(id INT PRIMARY KEY,role TEXT,isActive INT);
    INSERT INTO users VALUES(10,'delegate',1),(20,'warehouse',1),(30,'accountant',1),(40,'owner',1),(50,'senior_management',1);
    CREATE TABLE supplier_return_cases(id INT PRIMARY KEY,returnId INT,delegateId INT,createdById INT,creatorId INT,purchaseOrderId INT,purchaseOrderItemId INT,receiptId INT,receiptItemId INT,lotId INT,inventoryId INT,returnedQuantity NUMERIC,returnedUnit TEXT,returnReason TEXT,handoverStatus TEXT,rejectionReason TEXT,resolution TEXT,creatorDecision TEXT,revision INT DEFAULT 0,closedAt TEXT,originalPurchaseValue NUMERIC,currency TEXT,valuationBasis TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,parentReplacementPlanId INT);
    CREATE TABLE warehouse_returns(id INT PRIMARY KEY,inventoryId INT,purchaseOrderId INT,purchaseOrderItemId INT,sourceDeliveryDocumentId INT,receiptId INT,lotId INT,returnNumber TEXT,returnedQuantity NUMERIC DEFAULT 2);
    CREATE TABLE inventory(id INT PRIMARY KEY,itemName TEXT,linkedItemId INT);
    CREATE TABLE warehouse_receipts(id INT PRIMARY KEY,status TEXT,receiptNumber TEXT,purchaseOrderId INT);
    CREATE TABLE warehouse_receipt_items(id INT PRIMARY KEY,receiptId INT,inventoryId INT,purchaseOrderItemId INT,catalogItemId INT);
    CREATE TABLE inventory_lots(id INT PRIMARY KEY,receiptId INT,receiptItemId INT,sourceType TEXT,purchaseOrderId INT,purchaseOrderItemId INT,catalogItemId INT,issueUnit TEXT);
    CREATE TABLE inventory_lot_balances(id INT PRIMARY KEY,inventoryId INT,lotId INT);
    CREATE TABLE purchase_orders(id INT PRIMARY KEY,poNumber TEXT,status TEXT,siteId INT,sectionId INT,categoryId INT,assetId INT,ticketId INT,ticketItemId INT);
    CREATE TABLE purchase_order_items(id INT PRIMARY KEY,purchaseOrderId INT,itemName TEXT,catalogItemId INT,siteId INT,sectionId INT,categoryId INT,assetId INT,photoUrl TEXT);
    CREATE TABLE supplier_return_replacement_plans(id INT PRIMARY KEY,caseId INT,planNumber INT,status TEXT,purchaseOrderId INT,purchaseOrderItemId INT,quotedTotal NUMERIC,creditAllocated NUMERIC,additionalFunding NUMERIC,catalogItemId INT,itemName TEXT,replacementQuantity NUMERIC,replacementUnit TEXT);
    CREATE TABLE supplier_return_settlements(id INT PRIMARY KEY,caseId INT,type TEXT,status TEXT,operationKey TEXT,amount NUMERIC,referenceNumber TEXT);
    CREATE TABLE catalog_item_images(id INT PRIMARY KEY,itemId INT,imageType TEXT,sortOrder INT,imageUrl TEXT);
    CREATE TABLE supplier_return_replacement_links(caseId INT,purchaseOrderId INT,purchaseOrderItemId INT,receiptId INT,receiptItemId INT,lotId INT);
    INSERT INTO inventory(id,itemName) VALUES(1,'Material');
    INSERT INTO purchase_orders(id,poNumber) VALUES(1,'PR-ORIGINAL');
    INSERT INTO purchase_order_items(id,purchaseOrderId,itemName) VALUES(1,1,'Material');
  `);
  port = { execute: async (statement: any) => {
    const query = dialect.sqlToQuery(statement); calls.push(query);
    if (query.sql.includes("information_schema.TABLES")) {
      const installed = memory.prepare("SELECT name AS tableName FROM sqlite_master WHERE type='table'").all();
      return [installed.filter((row: any) => query.params.includes(row.tableName))];
    }
    return [memory.prepare(query.sql.replaceAll("<=>", "IS")).all(...query.params)];
  } };
});
afterEach(() => { memory.close(); vi.unstubAllEnvs(); });


const senior = { id: 50, role: "senior_management" };
const expected = [{ purchaseOrderId: 100, itemId: 1001 }];
async function read(orderIds: readonly number[] = [100]) {
  return readSeniorSupplierReturnPurchaseItems(senior, orderIds, port);
}
function seedSource(standalone = false) {
  memory.exec(`
    UPDATE inventory SET linkedItemId=501 WHERE id=1;
    UPDATE purchase_order_items SET catalogItemId=501 WHERE id=1;
    INSERT INTO warehouse_receipts(id,status,receiptNumber,purchaseOrderId) VALUES(50,'confirmed','RCV-50',${standalone ? "NULL" : "1"});
    INSERT INTO warehouse_receipt_items(id,receiptId,inventoryId,purchaseOrderItemId,catalogItemId) VALUES(60,50,1,${standalone ? "NULL" : "1"},501);
    INSERT INTO inventory_lots(id,receiptId,receiptItemId,sourceType,purchaseOrderId,purchaseOrderItemId,catalogItemId,issueUnit)
      VALUES(70,50,60,'receipt',${standalone ? "NULL,NULL" : "1,1"},501,'piece');
    INSERT INTO inventory_lot_balances VALUES(1,1,70);
    INSERT INTO purchase_orders(id,poNumber,status) VALUES(100,'PR-REPLACEMENT','pending_accounting'),(999,'PR-FOREIGN','pending_review');
    INSERT INTO purchase_order_items(id,purchaseOrderId,itemName,catalogItemId) VALUES(1001,100,'Replacement',601),(1002,100,'Sibling',602),(9991,999,'Foreign',601);
  `);
  seedCase(1, 100, 1001, standalone);
}
function seedCase(id: number, orderId: number, itemId: number, standalone = false, closed = false) {
  memory.prepare("INSERT INTO warehouse_returns(id,inventoryId,purchaseOrderId,purchaseOrderItemId,receiptId,lotId,returnNumber,returnedQuantity) VALUES(?,1,?,?,50,70,?,2)")
    .run(id, standalone ? null : 1, standalone ? null : 1, `RTN-${id}`);
  memory.prepare(`INSERT INTO supplier_return_cases(id,returnId,delegateId,createdById,creatorId,purchaseOrderId,purchaseOrderItemId,
    receiptId,receiptItemId,lotId,inventoryId,returnedQuantity,returnedUnit,returnReason,handoverStatus,closedAt)
    VALUES(?,?,10,20,?,?,?,50,60,70,1,2,'piece','reason','accepted',?)`)
    .run(id, id, standalone ? null : 30, standalone ? null : 1, standalone ? null : 1, closed ? "2026-11-30" : null);
  memory.prepare(`INSERT INTO supplier_return_replacement_plans(id,caseId,planNumber,status,purchaseOrderId,purchaseOrderItemId,catalogItemId,itemName,replacementQuantity,replacementUnit)
    VALUES(?,?,1,'pending_review',?,?,601,'Replacement',2,'piece')`).run(id, id, orderId, itemId);
}

describe("Senior supplier-return replacement purchase read source", () => {
  it("returns only the real replacement line from the existing source, without a sibling, original order, actions or writes", async () => {
    seedSource();
    expect(await read([1,100,999])).toEqual(expected);
    expect(calls.every(call => /^SELECT\b/.test(call.sql))).toBe(true);
    expect((await listSupplierReturns(senior, { status: "all" }, port)).items[0].replacementPurchaseOrderId).toBe(100);
  });
  it("preserves source visibility across existing plan/order states and closed cases", async () => {
    seedSource();
    for (const status of ["pending_review", "pending_accounting", "pending_management", "approved", "received"]) {
      memory.prepare("UPDATE supplier_return_replacement_plans SET status=?").run(status);
      memory.prepare("UPDATE purchase_orders SET status=? WHERE id=100").run(status);
      expect(await read()).toEqual(expected);
    }
    memory.exec("UPDATE supplier_return_cases SET closedAt='2026-11-30'");
    expect(await read()).toEqual(expected);
  });
  it("uses no list-page limit and returns matches beyond its current page", async () => {
    seedSource();
    memory.exec("INSERT INTO purchase_orders(id,poNumber) VALUES(101,'PR-101'); INSERT INTO purchase_order_items(id,purchaseOrderId,catalogItemId) VALUES(1011,101,601)");
    seedCase(2,101,1011);
    expect((await listSupplierReturns(senior,{pageSize:1},port)).items).toHaveLength(1);
    expect(await read([100,101])).toEqual([...expected,{purchaseOrderId:101,itemId:1011}]);
    expect(calls.filter(call => call.sql.includes("SELECT DISTINCT replacementOrder.id")).every(call => !call.sql.includes("LIMIT"))).toBe(true);
  });
  it.each([
    "DELETE FROM purchase_orders WHERE id=100",
    "DELETE FROM purchase_order_items WHERE id=1001",
    "UPDATE purchase_order_items SET purchaseOrderId=999 WHERE id=1001",
    "UPDATE supplier_return_replacement_plans SET purchaseOrderItemId=9991",
    "UPDATE purchase_order_items SET catalogItemId=602 WHERE id=1001",
    "UPDATE supplier_return_replacement_plans SET caseId=999",
    "UPDATE supplier_return_replacement_plans SET planNumber=2",
    "DELETE FROM warehouse_returns",
    "UPDATE warehouse_returns SET sourceDeliveryDocumentId=20",
    "UPDATE warehouse_returns SET inventoryId=99",
    "UPDATE warehouse_returns SET purchaseOrderId=999",
    "UPDATE warehouse_returns SET purchaseOrderItemId=9991",
    "UPDATE warehouse_returns SET returnedQuantity=1",
    "DELETE FROM purchase_orders WHERE id=1",
    "DELETE FROM purchase_order_items WHERE id=1",
    "UPDATE purchase_order_items SET purchaseOrderId=999 WHERE id=1",
    "DELETE FROM inventory",
    "DELETE FROM warehouse_receipts",
    "UPDATE warehouse_receipts SET status='draft'",
    "UPDATE warehouse_receipts SET purchaseOrderId=999",
    "DELETE FROM warehouse_receipt_items",
    "UPDATE warehouse_receipt_items SET receiptId=99",
    "UPDATE warehouse_receipt_items SET inventoryId=99",
    "UPDATE warehouse_receipt_items SET purchaseOrderItemId=9991",
    "DELETE FROM inventory_lots",
    "UPDATE inventory_lots SET receiptId=99",
    "UPDATE inventory_lots SET receiptItemId=99",
    "UPDATE inventory_lots SET purchaseOrderId=999",
    "UPDATE inventory_lots SET purchaseOrderItemId=9991",
    "UPDATE inventory_lots SET sourceType='opening_balance'",
    "UPDATE inventory_lots SET issueUnit='carton'",
    "UPDATE inventory_lots SET issueUnit=''",
    "UPDATE inventory_lots SET catalogItemId=999",
    "UPDATE warehouse_receipt_items SET catalogItemId=999",
    "UPDATE inventory SET linkedItemId=999",
    "UPDATE purchase_order_items SET catalogItemId=999 WHERE id=1",
    "UPDATE inventory_lots SET catalogItemId=NULL; UPDATE warehouse_receipt_items SET catalogItemId=NULL; UPDATE purchase_order_items SET catalogItemId=999 WHERE id=1",
    "DELETE FROM inventory_lot_balances",
    "UPDATE supplier_return_cases SET purchaseOrderItemId=NULL",
    "UPDATE warehouse_returns SET lotId=99",
    "UPDATE warehouse_returns SET receiptId=99",
  ])("denies missing, grafted or conflicting actual source: %s", async mutation => {
    seedSource(); expect(await read()).toEqual(expected);
    memory.exec(mutation);
    expect(await read()).toEqual([]);
  });
  it.each([null,20])("requires the real standalone source even with creatorId=%s", async creatorId => {
    seedSource(true);
    memory.prepare("UPDATE supplier_return_cases SET creatorId=?").run(creatorId);
    expect(await read()).toEqual(expected);
    for (const mutation of [
      "UPDATE warehouse_receipts SET status='draft'",
      "DELETE FROM inventory_lot_balances",
    ]) {
      memory.exec("SAVEPOINT source_check");
      memory.exec(mutation);
      expect(await read()).toEqual([]);
      memory.exec("ROLLBACK TO source_check; RELEASE source_check");
    }
    memory.exec("UPDATE supplier_return_cases SET creatorId=999");
    expect(await read()).toEqual([]);
  });
  it("validates the received parent replacement and the exact receipt/lot link for a later round", async () => {
    seedSource();
    memory.exec(`
      INSERT INTO warehouse_returns(id,inventoryId,returnNumber) VALUES(2,1,'RTN-PARENT');
      INSERT INTO supplier_return_cases(id,returnId,handoverStatus) VALUES(2,2,'accepted');
      INSERT INTO supplier_return_replacement_plans(id,caseId,planNumber,status,purchaseOrderId,purchaseOrderItemId,catalogItemId)
        VALUES(2,2,1,'received',1,1,501);
      INSERT INTO supplier_return_replacement_links(caseId,purchaseOrderId,purchaseOrderItemId,receiptId,receiptItemId,lotId) VALUES(2,1,1,50,60,70);
      UPDATE supplier_return_cases SET parentReplacementPlanId=2 WHERE id=1;
    `);
    expect(await read()).toEqual(expected);
    for (const mutation of [
      "UPDATE supplier_return_replacement_plans SET status='approved' WHERE id=2",
      "UPDATE supplier_return_replacement_plans SET purchaseOrderId=999 WHERE id=2",
      "UPDATE supplier_return_replacement_plans SET purchaseOrderItemId=9991 WHERE id=2",
      "UPDATE supplier_return_replacement_plans SET catalogItemId=999 WHERE id=2",
      "UPDATE supplier_return_cases SET handoverStatus='rejected' WHERE id=2",
      "DELETE FROM supplier_return_cases WHERE id=2",
      "DELETE FROM warehouse_returns WHERE id=2",
      "UPDATE supplier_return_replacement_links SET lotId=99",
      "UPDATE supplier_return_replacement_links SET receiptItemId=99",
      "UPDATE supplier_return_replacement_links SET purchaseOrderId=999",
    ]) {
      memory.exec("SAVEPOINT parent_check"); memory.exec(mutation);
      expect(await read()).toEqual([]);
      memory.exec("ROLLBACK TO parent_check; RELEASE parent_check");
    }
  });
  it("rechecks current actor identity on consecutive reads and rejects inactive/changed roles", async () => {
    seedSource(); expect(await read()).toEqual(expected);
    memory.exec("UPDATE users SET isActive=0 WHERE id=50");
    await expect(read()).rejects.toMatchObject({code:"FORBIDDEN"});
    memory.exec("UPDATE users SET isActive=1,role='accountant' WHERE id=50");
    await expect(read()).rejects.toMatchObject({code:"FORBIDDEN"});
    memory.exec("DELETE FROM users WHERE id=50");
    await expect(read()).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("does not query for other roles, invalid IDs or an empty scope", async () => {
    seedSource(); calls.length=0;
    for (const role of ["accountant","owner","admin","delegate","executive_director"]) {
      expect(await readSeniorSupplierReturnPurchaseItems({id:50,role},[100],port)).toEqual([]);
    }
    for (const ids of [[],[0],[-1],[100,NaN],[100,1.5],[Number.MAX_SAFE_INTEGER+1]]) {
      expect(await read(ids)).toEqual([]);
    }
    expect(await readSeniorSupplierReturnPurchaseItems({id:0,role:"senior_management"},[100],port)).toEqual([]);
    expect(calls).toEqual([]);
  });
  it("returns no extra grant with a disabled database or any missing optional table", async () => {
    seedSource();
    databaseName="other_database"; expect(await read()).toEqual([]);
    databaseName="cmms"; vi.stubEnv("SUPPLIER_RETURN_FOLLOWUP_ENABLED","false"); expect(await read()).toEqual([]);
    databaseName="copycmms2";
    for (const table of ["supplier_return_cases","supplier_return_replacement_plans","supplier_return_settlements","supplier_return_replacement_links"]) {
      memory.exec("SAVEPOINT table_check"); memory.exec(`DROP TABLE ${table}`);
      calls.length=0; expect(await read()).toEqual([]);
      expect(calls.some(call => call.sql.includes("SELECT DISTINCT replacementOrder.id"))).toBe(false);
      memory.exec("ROLLBACK TO table_check; RELEASE table_check");
    }
  });
  it("chunks 1001 distinct parents plus repeated IDs into three bounded lookup reads", async () => {
    seedSource();
    const orderIds = [100];
    const orderInsert = memory.prepare("INSERT INTO purchase_orders(id,poNumber) VALUES(?,?)");
    const itemInsert = memory.prepare("INSERT INTO purchase_order_items(id,purchaseOrderId,catalogItemId) VALUES(?,?,601)");
    for(let index=1;index<=1000;index++) {
      const orderId=10000+index,itemId=20000+index;
      orderInsert.run(orderId,`PR-${orderId}`); itemInsert.run(itemId,orderId);
      seedCase(index+1,orderId,itemId,false,index % 2 === 0);
      orderIds.push(orderId);
    }
    calls.length=0;
    expect(await read([...orderIds,...orderIds])).toHaveLength(1001);
    expect(calls).toHaveLength(6);
    const lookups=calls.filter(call => call.sql.includes("SELECT DISTINCT replacementOrder.id"));
    expect(lookups.map(call => call.params.length)).toEqual([500,500,1]);
  });
  it("propagates infrastructure failures instead of treating them as an empty permitted scope", async () => {
    seedSource();
    await expect(readSeniorSupplierReturnPurchaseItems(senior,[100],{execute:async()=>{throw Error("offline");}})).rejects.toThrow("offline");
    await expect(readSeniorSupplierReturnPurchaseItems(senior,[100],{execute:async()=>[{}]} as any)).rejects.toThrow("Invalid supplier return response");
  });
});
