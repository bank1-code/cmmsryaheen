import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const emergency = vi.hoisted(() => new Map<number, any>());
vi.mock("../services/emergency-purchases/service", () => ({ loadEmergencyItemStates: async (_tx: unknown, ids: number[]) => new Map(ids.filter(id => emergency.has(id)).map(id => [id, emergency.get(id)])) }));
vi.mock("../supplier-return-followup/runtime", () => ({ trialEnabled: async () => false }));
import { confirmedManualPurchaseReceiptQuantity, loadExecution, SqlExecutionStore } from "../routers/maintenance-teams/execution.repository";
import { ProductionMaterialGateway } from "../routers/maintenance-teams/execution.materials";
import { MaintenanceTeamTicketService } from "../maintenance-team-tickets/service";
import type { Snapshot } from "../../shared/maintenance-team-tickets/model";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const stores: any[] = [];
const warehouseActor = { id: 2, role: "warehouse", active: true };
const proofSource = { purchaseOrderId: 8, purchaseOrderItemId: 7, ticketId: 100, ticketItemId: 101, unit: "قطعة" };
beforeEach(() => { emergency.clear(); vi.stubEnv("CATALOG_ENABLED", "false"); });
afterEach(() => { stores.splice(0).forEach(db => db.close()); vi.unstubAllEnvs(); });

function fixture() {
  const memory = new DatabaseSync(":memory:"); stores.push(memory);
  memory.function("LEAST", { varargs: true }, (...xs: number[]) => Math.min(...xs));
  memory.function("GREATEST", { varargs: true }, (...xs: number[]) => Math.max(...xs));
  memory.function("FLOOR", (x: number) => Math.floor(x));
  memory.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,role TEXT,isActive INTEGER);
    CREATE TABLE tickets(id INTEGER PRIMARY KEY,workflowModel TEXT,status TEXT,assignedToId INTEGER,maintenanceResponsibleDepartment TEXT,maintenanceResponsibleManagerId INTEGER,reportedById INTEGER,sourceTaskId INTEGER,parentTicketId INTEGER);
    CREATE TABLE ticket_tasks(id INTEGER PRIMARY KEY,ticketId INTEGER,convertedTicketId INTEGER);
    CREATE TABLE ticket_task_assignees(taskId INTEGER,userId INTEGER);
    CREATE TABLE ticket_items(id INTEGER PRIMARY KEY,ticketId INTEGER,status TEXT,responsibleDepartment TEXT,responsibleManagerId INTEGER);
    CREATE TABLE ticket_material_executions(id INTEGER PRIMARY KEY,ticketId INTEGER,ticketItemId INTEGER,ticketNumber TEXT,titleSnapshot TEXT,warehouseId INTEGER,responsibleManagerId INTEGER,siteId INTEGER,sectionId INTEGER,assetId INTEGER,stage TEXT,outcome TEXT,revision INTEGER,materialRound INTEGER,assignedById INTEGER,updatedAt TEXT);
    CREATE TABLE ticket_material_needs(id INTEGER PRIMARY KEY,assignmentId INTEGER,catalogItemId INTEGER,itemNameSnapshot TEXT,originalItemName TEXT,unitSnapshot TEXT,requestedQuantity INTEGER,usedQuantity INTEGER,requestedById INTEGER,warehouseId INTEGER,materialRound INTEGER);
    CREATE TABLE ticket_material_supply_links(id INTEGER PRIMARY KEY,needId INTEGER,sourceKind TEXT,sourceId INTEGER,sourceNumber TEXT,linkedQuantity INTEGER,status TEXT);
    CREATE TABLE ticket_material_delivery_links(id INTEGER PRIMARY KEY,needId INTEGER,deliveryDocumentId INTEGER,deliveryNumber TEXT,lotId INTEGER,inventoryTransactionId INTEGER,issuedQuantity INTEGER,receivedById INTEGER,usedQuantity INTEGER,returnedQuantity INTEGER);
    CREATE TABLE ticket_material_return_links(id INTEGER PRIMARY KEY,deliveryLinkId INTEGER,sourceDeliveryDocumentId INTEGER,warehouseReturnId INTEGER,returnNumber TEXT,quantity INTEGER,actorId INTEGER);
    CREATE TABLE ticket_material_actions(id INTEGER PRIMARY KEY AUTOINCREMENT,assignmentId INTEGER,actorId INTEGER,kind TEXT,note TEXT,revision INTEGER,operationKey TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE ticket_material_operations(operationKey TEXT PRIMARY KEY,assignmentId INTEGER,actorId INTEGER,fingerprint TEXT,resultJson TEXT);
    CREATE TABLE notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,title TEXT,message TEXT,type TEXT,eventKey TEXT,relatedTicketId INTEGER);
    CREATE TABLE audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,action TEXT,entityType TEXT,entityId INTEGER,oldValues TEXT,newValues TEXT,ipAddress TEXT,userAgent TEXT);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY,nameAr TEXT,type TEXT,isActive INTEGER);
    CREATE TABLE inventory(id INTEGER PRIMARY KEY,itemName TEXT,internalCode TEXT,warehouseId INTEGER,quantity NUMERIC,issueUnit TEXT,unit TEXT,isFrozen INTEGER,linkedItemId INTEGER);
    CREATE TABLE inventory_lots(id INTEGER PRIMARY KEY,sourceType TEXT,receiptId INTEGER,receiptItemId INTEGER,purchaseOrderId INTEGER,purchaseOrderItemId INTEGER,catalogItemId INTEGER,originalQuantity NUMERIC,remainingQuantity NUMERIC,conversionFactor NUMERIC,purchaseUnit TEXT,issueUnit TEXT,specificationStatus TEXT,specificationRejectedQuantity NUMERIC,specificationRejectedRemainingQuantity NUMERIC,trackingToken TEXT,lotCode TEXT,createdAt TEXT,expiryDate TEXT,issueUnitCost NUMERIC);
    CREATE TABLE inventory_lot_balances(inventoryId INTEGER,lotId INTEGER,quantity NUMERIC);
    CREATE TABLE inventory_transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,inventoryId INTEGER,lotId INTEGER,receiptId INTEGER,purchaseOrderItemId INTEGER,type TEXT,transactionType TEXT,quantity NUMERIC,unitCost NUMERIC,totalCost NUMERIC);
    CREATE TABLE warehouse_receipts(id INTEGER PRIMARY KEY,purchaseOrderId INTEGER,status TEXT,isDraft INTEGER);
    CREATE TABLE warehouse_receipt_items(id INTEGER PRIMARY KEY,receiptId INTEGER,purchaseOrderItemId INTEGER,inventoryId INTEGER,catalogItemId INTEGER,receivedQuantity NUMERIC,purchaseUnit TEXT);
    CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY,poNumber TEXT,status TEXT,ticketId INTEGER,ticketItemId INTEGER);
    CREATE TABLE purchase_order_items(id INTEGER PRIMARY KEY,purchaseOrderId INTEGER,status TEXT,catalogItemId INTEGER,unit TEXT,quantity NUMERIC,receivedQuantity NUMERIC,receivedAt TEXT);
    CREATE TABLE delivery_documents(id INTEGER PRIMARY KEY,lotId INTEGER,deliveredToId INTEGER);
    INSERT INTO users VALUES(1,'المسؤول','maintenance_manager',1),(2,'المستودع','warehouse',1),(3,'الفني','technician',1),(4,'فني أجنبي','technician',1);
    INSERT INTO tickets VALUES(100,'sub_ticket','in_progress',3,'maintenance_report_department_general',1,1,NULL,NULL);
    INSERT INTO ticket_items VALUES(101,100,'in_progress','maintenance_report_department_general',1);
    INSERT INTO ticket_material_executions VALUES(1,100,101,'MT-TEST-01','فحص',10,1,1,11,NULL,'waiting_material',NULL,3,1,1,NULL);
    INSERT INTO ticket_material_needs VALUES(20,1,NULL,'مادة نصية','مادة نصية','قطعة',2,NULL,3,10,1);
    INSERT INTO ticket_material_supply_links VALUES(30,20,'purchase',7,'PR-TEST',2,'pending');
    INSERT INTO warehouses VALUES(10,'الرئيسي','main',1),(22,'الفريق','branch',1),(23,'أجنبي','branch',1);
    INSERT INTO inventory VALUES(500,'مادة نصية','INV-MAIN',10,0,'قطعة','قطعة',0,NULL),(501,'مادة نصية','INV-TEAM',10,2,'قطعة','قطعة',0,NULL);
    INSERT INTO purchase_orders VALUES(8,'PR-TEST','received',100,101);
    INSERT INTO purchase_order_items VALUES(7,8,'delivered_to_warehouse',NULL,'قطعة',2,2,'2026-12-06');
    INSERT INTO warehouse_receipts VALUES(40,8,'confirmed',1);
    INSERT INTO warehouse_receipt_items VALUES(41,40,7,500,NULL,2,'قطعة');
    INSERT INTO inventory_lots VALUES(60,'receipt',40,41,8,7,NULL,2,2,1,'قطعة','قطعة',NULL,0,0,'LOT-TEST','LOT-001','2026-12-06',NULL,2);
    INSERT INTO inventory_lot_balances VALUES(500,60,0),(501,60,2);
    INSERT INTO inventory_transactions(inventoryId,lotId,receiptId,purchaseOrderItemId,type,transactionType,quantity,unitCost,totalCost) VALUES(500,60,40,7,'in','purchase',2,2,4);
  `);
  const queries: string[] = [], dialect = new MySqlDialect();
  let queryFailure = false;
  const tx: any = { execute: async (statement: any) => {
    const query = dialect.sqlToQuery(statement), text = query.sql.replace(/ FOR UPDATE\b/g, ""); queries.push(text);
    if (queryFailure && text.includes("AS postedQuantity")) throw Error("receipt query unavailable");
    if (/^\s*SELECT/i.test(text)) return [memory.prepare(text).all(...query.params), []];
    const result = memory.prepare(text).run(...query.params);
    return [{ affectedRows: Number(result.changes), insertId: Number(result.lastInsertRowid) }, []];
  } };
  const writers = {
    lotsEnabled: () => true,
    issue: vi.fn(async (input: any) => {
      expect(input).toMatchObject({ inventoryId: 501, lotTrackingToken: "LOT-TEST", quantity: 2, deliveredToId: 3, unit: "قطعة", ticketId: 100, ticketItemId: 101 });
      memory.exec("UPDATE inventory SET quantity=quantity-2 WHERE id=501; UPDATE inventory_lot_balances SET quantity=quantity-2 WHERE inventoryId=501 AND lotId=60; UPDATE inventory_lots SET remainingQuantity=remainingQuantity-2 WHERE id=60; INSERT INTO delivery_documents VALUES(90,60,3);");
      return { deliveryDocumentId: 90, deliveryNumber: "DLV-TEST", lotId: 60, inventoryTransactionId: 91 };
    }),
    recipientReturn: vi.fn(async (input: any) => {
      expect(input).toMatchObject({ sourceDeliveryDocumentId: 90, returnedQuantity: 1, returnedById: 2 });
      // The production gateway delegates valuation to this canonical writer,
      // with the original delivery identity, never today's average or a new PO.
      memory.exec("UPDATE inventory SET quantity=quantity+1 WHERE id=501; UPDATE inventory_lot_balances SET quantity=quantity+1 WHERE inventoryId=501 AND lotId=60; UPDATE inventory_lots SET remainingQuantity=remainingQuantity+1 WHERE id=60;");
      return { returnId: 92, returnNumber: "RTN-TEST", quantity: 1, unitCost: 2, totalCost: 2 };
    }),
  } as any;
  const gateway = (state: Snapshot) => new ProductionMaterialGateway(tx, state, warehouseActor, {}, async () => writers);
  const store = new SqlExecutionStore(1, warehouseActor, {}, async () => ({ db: { transaction: async (work: any) => {
    memory.exec("BEGIN"); try { const value = await work(tx); memory.exec("COMMIT"); return value; } catch (error) { memory.exec("ROLLBACK"); throw error; }
  } } as any, gateway: (_tx, state) => gateway(state) }));
  return { memory, tx, queries, writers, gateway, store, failQuery: () => { queryFailure = true; },
    read: () => loadExecution(tx, 1, warehouseActor, {}, false), proof: () => confirmedManualPurchaseReceiptQuantity(tx, proofSource) };
}

describe("direct material execution SQL adapter", () => {
  function directFixture() {
    const f = fixture();
    f.memory.exec(`UPDATE users SET role='it_member' WHERE id IN (3,4);
      UPDATE tickets SET assignedToId=3,maintenanceResponsibleDepartment='maintenance_report_department_it';
      UPDATE ticket_items SET responsibleDepartment='maintenance_report_department_it';
      UPDATE ticket_material_executions SET warehouseId=10;
      UPDATE ticket_material_needs SET warehouseId=10;
      `);
    return f;
  }
  it("loads current direct assignee and main warehouse without querying either team table", async () => {
    const f = directFixture();
    const state = await loadExecution(f.tx, 1, {id:3,role:"it_member",active:true}, {}, false);
    expect(state.teams).toEqual([]);
    expect(state.memberships).toEqual([]);
    expect(state.assignments[0]).toMatchObject({directExecutorId:3,teamId:0,warehouseId:10});
    expect(state.tickets[0]).toMatchObject({assignmentMode:"name",assignedToId:3});
  });
  it("denies a foreign executor and rejects writes if main is deactivated", async () => {
    const f = directFixture();
    await expect(loadExecution(f.tx,1,{id:4,role:"it_member",active:true},{},false)).rejects.toMatchObject({code:"FORBIDDEN"});
    f.memory.exec("UPDATE warehouses SET isActive=0 WHERE id=10");
    await expect(loadExecution(f.tx,1,warehouseActor,{},true)).rejects.toMatchObject({code:"CONFLICT"});
  });
  it('allows active named GENERAL participants only through the exact converted task and parent', async () => {
    const f=fixture();
    f.memory.exec('UPDATE tickets SET sourceTaskId=9,parentTicketId=99; INSERT INTO ticket_tasks VALUES(9,99,100); INSERT INTO ticket_task_assignees VALUES(9,4);');
    expect((await loadExecution(f.tx,1,{id:4,role:'technician',active:true},{},false)).assignments[0].directExecutorIds).toEqual([3,4]);
    f.memory.exec('UPDATE ticket_tasks SET convertedTicketId=101');
    await expect(loadExecution(f.tx,1,{id:4,role:'technician',active:true},{},false)).rejects.toMatchObject({code:'FORBIDDEN'});
    f.memory.exec('UPDATE ticket_tasks SET convertedTicketId=100,ticketId=98');
    await expect(loadExecution(f.tx,1,{id:4,role:'technician',active:true},{},false)).rejects.toMatchObject({code:'FORBIDDEN'});
    f.memory.exec('UPDATE ticket_tasks SET ticketId=99; UPDATE users SET isActive=0 WHERE id=4');
    await expect(loadExecution(f.tx,1,{id:4,role:'technician',active:true},{},false)).rejects.toMatchObject({code:'FORBIDDEN'});
  });
  it('issues from main to an active GENERAL task participant and rechecks their current role',async()=>{
    const f=fixture();f.memory.exec('UPDATE tickets SET sourceTaskId=9,parentTicketId=99; INSERT INTO ticket_tasks VALUES(9,99,100); INSERT INTO ticket_task_assignees VALUES(9,4);');
    await f.read();
    f.memory.exec("UPDATE users SET role='branch_manager' WHERE id=4");
    const service=new MaintenanceTeamTicketService(f.store);
    await expect(service.issueByWarehouse(2,{assignmentId:1,expectedRevision:3,operationKey:'stale-participant'},20,4)).rejects.toThrow();
    expect(f.writers.issue).not.toHaveBeenCalled();
  });

});

describe("manual team purchase receipt after the same Lot moves to branch", () => {
  it("recovers the pending source from posted receipt facts with main=0 and branch=2, and does not mutate during a read", async () => {
    const f = fixture();
    expect(await f.proof()).toBe(2);
    const state = await f.read();
    expect(state.supplies[0].status).toBe("received");
    expect(f.memory.prepare("SELECT status FROM ticket_material_supply_links WHERE id=30").get().status).toBe("pending");
    expect(await f.gateway(state).stockChoices(10, "قطعة", "", 20)).toEqual([{ inventoryId: 501, name: "مادة نصية", code: "INV-TEAM", unit: "قطعة", available: 2 }]);
  });
  it("verifies recovered received once, persists its revision/source, and retries without another receipt or action", async () => {
    const f = fixture(), service = new MaintenanceTeamTicketService(f.store);
    const command = { assignmentId: 1, expectedRevision: 3, operationKey: "verify-1" };
    expect(await service.receivePurchase(2, command, 30)).toEqual({ revision: 4 });
    expect(f.memory.prepare("SELECT status FROM ticket_material_supply_links WHERE id=30").get().status).toBe("received");
    expect(await service.receivePurchase(2, command, 30)).toEqual({ revision: 4 });
    expect(await service.receivePurchase(2, { ...command, expectedRevision: 4, operationKey: "verify-2" }, 30)).toEqual({ revision: 4 });
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM ticket_material_actions WHERE kind='purchase_received'").get().n).toBe(1);
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM inventory_transactions").get().n).toBe(1);
  });
  it("keeps exact physical selection, consumption and return delegation after catalog is re-enabled", async () => {
    const f = fixture(); vi.stubEnv("CATALOG_ENABLED", "true");
    const state = await f.read(), gateway = f.gateway(state);
    const deliveries = await gateway.issueNeed(20, { operationKey: "issue", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10,
      inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } });
    expect(deliveries[0]).toMatchObject({ lotId: 60, quantity: 2, catalogItemId: null, inventoryTransactionId: 91 });
    state.deliveries.push({ ...deliveries[0], id: 50, needId: 20, used: 1, returned: 0 });
    await gateway.returnToWarehouse({ operationKey: "return", sourceDeliveryId: 90, quantity: 1, actorId: 2 });
    expect(f.writers.issue).toHaveBeenCalledOnce(); expect(f.writers.recipientReturn).toHaveBeenCalledOnce();
    expect(f.memory.prepare("SELECT remainingQuantity,issueUnitCost FROM inventory_lots WHERE id=60").get()).toMatchObject({ remainingQuantity: 1, issueUnitCost: 2 });
    expect(await f.proof()).toBe(2); // Consumption/recipient return never erases receiving history.
  });
  it.each([
    ["foreign PO Lot", "UPDATE inventory_lots SET purchaseOrderId=9"],
    ["foreign PO item Lot", "UPDATE inventory_lots SET purchaseOrderItemId=9"],
    ["foreign ticket", "UPDATE purchase_orders SET ticketId=999"],
    ["foreign ticket item", "UPDATE purchase_orders SET ticketItemId=999"],
    ["foreign receipt line", "UPDATE warehouse_receipt_items SET purchaseOrderItemId=9"],
    ["foreign receipt header", "UPDATE inventory_lots SET receiptId=99"],
    ["foreign origin warehouse", "UPDATE inventory SET warehouseId=23 WHERE id=500"],
    ["inactive origin warehouse", "UPDATE warehouses SET isActive=0 WHERE id=10"],
    ["unconfirmed receipt", "UPDATE warehouse_receipts SET status='draft'"],
    ["missing receipt", "DELETE FROM warehouse_receipts"],
    ["missing posting", "DELETE FROM inventory_transactions"],
    ["foreign posting Lot", "UPDATE inventory_transactions SET lotId=999"],
    ["foreign posting item", "UPDATE inventory_transactions SET purchaseOrderItemId=999"],
    ["foreign posting inventory", "UPDATE inventory_transactions SET inventoryId=501"],
    ["nonpurchase posting", "UPDATE inventory_transactions SET transactionType='transfer'"],
    ["different issue unit", "UPDATE inventory_lots SET issueUnit='لتر'"],
    ["conflicting catalog identity", "UPDATE purchase_order_items SET catalogItemId=10; UPDATE inventory_lots SET catalogItemId=11"],
    ["pending specifications", "UPDATE inventory_lots SET specificationStatus='pending'"],
    ["rejected specifications", "UPDATE inventory_lots SET specificationStatus='rejected'"],
  ])("refuses %s as receipt proof", async (_label, change) => {
    const f = fixture(), state = await f.read(); f.memory.exec(change);
    expect(await f.proof()).toBe(0);
    await expect(f.gateway(state).receivePurchase({ operationKey: "verify", sourceId: 7 })).rejects.toThrow();
  });
  it.each([
    "UPDATE warehouse_receipt_items SET receivedQuantity=1",
    "UPDATE inventory_lots SET originalQuantity=1",
    "UPDATE inventory_transactions SET quantity=1",
    "UPDATE inventory_lots SET specificationStatus='partial',specificationRejectedQuantity=1,specificationRejectedRemainingQuantity=0",
  ])("does not recover a full need from partial documented coverage: %s", async change => {
    const f = fixture(); f.memory.exec(change); expect(await f.proof()).toBe(1);
    expect((await f.read()).supplies[0].status).toBe("pending");
    await expect(f.gateway(await f.read()).receivePurchase({ operationKey: "verify", sourceId: 7 })).rejects.toThrow("أكمل الاستلام الفعلي");
  });
  it("refuses ambiguous duplicate Lot lineage for a receipt line, including a partially rejected line", async () => {
    const f = fixture(); f.memory.exec("INSERT INTO inventory_lots SELECT 61,sourceType,receiptId,receiptItemId,purchaseOrderId,purchaseOrderItemId,catalogItemId,originalQuantity,remainingQuantity,conversionFactor,purchaseUnit,issueUnit,specificationStatus,specificationRejectedQuantity,specificationRejectedRemainingQuantity,'DUP','DUP',createdAt,expiryDate,issueUnitCost FROM inventory_lots WHERE id=60; INSERT INTO inventory_transactions(inventoryId,lotId,receiptId,purchaseOrderItemId,type,transactionType,quantity) VALUES(500,61,40,7,'in','purchase',2)");
    expect(await f.proof()).toBe(0);
    f.memory.exec("UPDATE inventory_lots SET specificationStatus='partial',specificationRejectedQuantity=1,specificationRejectedRemainingQuantity=0");
    expect(await f.proof()).toBe(0);
    f.memory.exec("UPDATE inventory_lots SET specificationStatus='pending' WHERE id=61");
    expect(await f.proof()).toBe(0);
  });
  it("accepts the actual source PO on a combined receipt whose entry header is another PO", async () => {
    const f = fixture(); f.memory.exec("INSERT INTO purchase_orders VALUES(999,'PR-ENTRY','received',999,999); UPDATE warehouse_receipts SET purchaseOrderId=999"); expect(await f.proof()).toBe(2);
  });
  it("uses the canonical conversion factor for a supplier pack received against a manual piece request", async () => {
    const f = fixture(); f.memory.exec("UPDATE warehouse_receipt_items SET purchaseUnit='علبة',receivedQuantity=1; UPDATE inventory_lots SET purchaseUnit='علبة',conversionFactor=2");
    expect(await f.proof()).toBe(2); expect((await f.read()).supplies[0].status).toBe("received");
  });
  it("accepts coherent catalog links added after reactivation without inventing a manual catalog ID", async () => {
    const f = fixture(); vi.stubEnv("CATALOG_ENABLED", "true");
    f.memory.exec("UPDATE purchase_order_items SET catalogItemId=10; UPDATE warehouse_receipt_items SET catalogItemId=10; UPDATE inventory_lots SET catalogItemId=10");
    expect((await f.read()).needs[0].catalogItemId).toBeNull();
    expect(await f.gateway(await f.read()).receivePurchase({ operationKey: "verify", sourceId: 7 })).toMatchObject({ status: "received", quantity: 2 });
  });
  it.each(["pending_review", "pending_estimate", "pending_accounting", "pending_management", "draft", "rejected", "revision_needed"])("preserves current approval refusal: %s", async status => {
    const f = fixture(); f.memory.prepare("UPDATE purchase_orders SET status=?").run(status);
    expect((await f.read()).supplies[0].status).not.toBe("received");
    await expect(f.gateway(await f.read()).receivePurchase({ operationKey: "verify", sourceId: 7 })).rejects.toThrow("الاعتمادات");
  });
  it("preserves emergency holds even when a posted receipt exists", async () => {
    const f = fixture(); emergency.set(7, { approved: false });
    expect((await f.read()).supplies[0].status).toBe("pending");
    await expect(f.gateway(await f.read()).receivePurchase({ operationKey: "verify", sourceId: 7 })).rejects.toThrow("الاعتمادات");
  });
  it("propagates receipt infrastructure failures instead of returning pending/empty stock", async () => {
    const f = fixture(); f.failQuery(); await expect(f.read()).rejects.toThrow("receipt query unavailable");
  });
  it("still refuses an unrelated same-unit branch Lot and a foreign recipient at final issue", async () => {
    const f = fixture(), state = await f.read();
    f.memory.exec("UPDATE inventory_lots SET purchaseOrderItemId=999 WHERE id=60");
    await expect(f.gateway(state).issueNeed(20, { operationKey: "foreign-lot", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10, inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } })).rejects.toThrow("دفعات طلب الشراء");
    f.memory.exec("UPDATE inventory_lots SET purchaseOrderItemId=7 WHERE id=60");
    await expect(f.gateway(state).issueNeed(20, { operationKey: "foreign-recipient", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10, inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 4, location: { siteId: 1, sectionId: 11 } })).rejects.toThrow("الاستلام متاح");
    expect(f.writers.issue).not.toHaveBeenCalled();
  });
  it.each([
    "UPDATE inventory SET quantity=1 WHERE id=501",
    "UPDATE inventory_lot_balances SET quantity=1 WHERE inventoryId=501",
    "UPDATE inventory SET isFrozen=1 WHERE id=501",
    "UPDATE warehouses SET isActive=0 WHERE id=10",
    "UPDATE inventory_lots SET specificationStatus='pending'",
  ])("rechecks current stock/warehouse/specification after receipt recovery: %s", async change => {
    const f = fixture(), state = await f.read(); f.memory.exec(change);
    await expect(f.gateway(state).issueNeed(20, { operationKey: "stale-stock", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10,
      inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } })).rejects.toThrow();
    expect(f.writers.issue).not.toHaveBeenCalled();
  });
  it.each([
    "UPDATE inventory_lots SET purchaseOrderId=999",
    "UPDATE inventory_lots SET receiptId=999",
    "UPDATE warehouse_receipt_items SET purchaseOrderItemId=999",
    "UPDATE warehouse_receipts SET status='draft'",
    "DELETE FROM inventory_transactions",
    "UPDATE inventory_transactions SET purchaseOrderItemId=999",
    "UPDATE inventory SET warehouseId=23 WHERE id=500",
  ])("rechecks selected Lot receipt/PO provenance at final issue: %s", async change => {
    const f = fixture(), state = await f.read(); f.memory.exec(change);
    await expect(f.gateway(state).issueNeed(20, { operationKey: "stale-provenance", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10,
      inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } })).rejects.toThrow("دفعات طلب الشراء");
    expect(f.writers.issue).not.toHaveBeenCalled();
  });
  it("rechecks a new emergency hold after receipt recovery before issuing physical stock", async () => {
    const f = fixture(), state = await f.read(); emergency.set(7, { approved: false });
    await expect(f.gateway(state).issueNeed(20, { operationKey: "stale-emergency", ticketId: 100, ticketNumber: "MT-TEST-01", warehouseId: 10,
      inventoryId: 501, catalogItemId: null, quantity: 2, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } })).rejects.toThrow();
    expect(f.writers.issue).not.toHaveBeenCalled();
  });
});
