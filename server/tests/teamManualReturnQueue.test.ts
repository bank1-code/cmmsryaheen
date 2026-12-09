import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../maintenance-team-tickets/ticket-translations", () => ({ queueTeamTicketTranslations: async () => {} }));
vi.mock("../services/emergency-purchases/service", () => ({ loadEmergencyItemStates: async () => new Map() }));
vi.mock("../supplier-return-followup/runtime", () => ({ trialEnabled: async () => false }));
import { SqlTicketTeamAssignmentRepository } from "../routers/maintenance-teams/assignment.repository";
import { SqlExecutionStore } from "../routers/maintenance-teams/execution.repository";
import { ProductionMaterialGateway } from "../routers/maintenance-teams/execution.materials";
import { TicketTeamAssignmentService } from "../maintenance-team-tickets/assignment/service";
import { MaintenanceTeamTicketService } from "../maintenance-team-tickets/service";
import { readMaterialCostIssues } from "../services/material-costs/reader";
import { materialCostEvents, summarizeMaterialCosts } from "../../shared/material-execution-costs";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const databases: any[] = [];
afterEach(() => { databases.splice(0).forEach(db => db.close()); vi.unstubAllEnvs(); });
const actor = { id: 2, role: "warehouse", active: true };
function fixture() {
  const mem = new DatabaseSync(":memory:"); databases.push(mem);
  mem.function("LEAST", { varargs: true }, (...xs: number[]) => Math.min(...xs));
  mem.function("GREATEST", { varargs: true }, (...xs: number[]) => Math.max(...xs));
  mem.function("FLOOR", (x: number) => Math.floor(x));
  mem.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,role TEXT,isActive INTEGER);
    CREATE TABLE maintenance_teams(id INTEGER PRIMARY KEY,name TEXT,warehouseId INTEGER,isActive INTEGER,createdById INTEGER,updatedById INTEGER);
    CREATE TABLE maintenance_team_members(teamId INTEGER,userId INTEGER,isActive INTEGER,joinedAt TEXT,leftAt TEXT,updatedById INTEGER);
    CREATE TABLE tickets(id INTEGER PRIMARY KEY,workflowModel TEXT,status TEXT,description TEXT,assignedToId INTEGER,maintenanceResponsibleDepartment TEXT,maintenanceResponsibleManagerId INTEGER,reportedById INTEGER,sourceTaskId INTEGER,parentTicketId INTEGER);
    CREATE TABLE ticket_tasks(id INTEGER PRIMARY KEY,ticketId INTEGER,convertedTicketId INTEGER);
    CREATE TABLE ticket_task_assignees(taskId INTEGER,userId INTEGER);
    CREATE TABLE ticket_items(id INTEGER PRIMARY KEY,ticketId INTEGER,status TEXT,responsibleDepartment TEXT,responsibleManagerId INTEGER);
    CREATE TABLE ticket_material_executions(id INTEGER PRIMARY KEY,teamId INTEGER,ticketId INTEGER,ticketItemId INTEGER,ticketNumber TEXT,titleSnapshot TEXT,warehouseId INTEGER,responsibleManagerId INTEGER,siteId INTEGER,sectionId INTEGER,assetId INTEGER,stage TEXT,outcome TEXT,revision INTEGER,materialRound INTEGER,assignedById INTEGER,createdAt TEXT);
    CREATE TABLE ticket_material_needs(id INTEGER PRIMARY KEY,assignmentId INTEGER,catalogItemId INTEGER,itemNameSnapshot TEXT,originalItemName TEXT,unitSnapshot TEXT,requestedQuantity INTEGER,usedQuantity INTEGER,requestedById INTEGER,warehouseId INTEGER,materialRound INTEGER,createdAt TEXT);
    CREATE TABLE ticket_material_supply_links(id INTEGER PRIMARY KEY,needId INTEGER,sourceKind TEXT,sourceId INTEGER,sourceNumber TEXT,linkedQuantity INTEGER,status TEXT);
    CREATE TABLE ticket_material_delivery_links(id INTEGER PRIMARY KEY,needId INTEGER,deliveryDocumentId INTEGER,deliveryNumber TEXT,lotId INTEGER,inventoryTransactionId INTEGER,issuedQuantity INTEGER,receivedById INTEGER,usedQuantity INTEGER,returnedQuantity INTEGER);
    CREATE TABLE ticket_material_return_links(id INTEGER PRIMARY KEY AUTOINCREMENT,deliveryLinkId INTEGER,sourceDeliveryDocumentId INTEGER,warehouseReturnId INTEGER,returnNumber TEXT,quantity INTEGER,actorId INTEGER);
    CREATE TABLE ticket_material_actions(id INTEGER PRIMARY KEY AUTOINCREMENT,assignmentId INTEGER,actorId INTEGER,kind TEXT,note TEXT,revision INTEGER,operationKey TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE ticket_material_operations(operationKey TEXT PRIMARY KEY,assignmentId INTEGER,actorId INTEGER,fingerprint TEXT,resultJson TEXT);
    CREATE TABLE notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,title TEXT,message TEXT,type TEXT,eventKey TEXT,relatedTicketId INTEGER);
    CREATE TABLE audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,action TEXT,entityType TEXT,entityId INTEGER,oldValues TEXT,newValues TEXT,ipAddress TEXT,userAgent TEXT);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY,nameAr TEXT,type TEXT,isActive INTEGER);
    CREATE TABLE sites(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE sections(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE assets(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE inventory(id INTEGER PRIMARY KEY,itemName TEXT,internalCode TEXT,warehouseId INTEGER,quantity NUMERIC,issueUnit TEXT,unit TEXT,isFrozen INTEGER,linkedItemId INTEGER);
    CREATE TABLE inventory_lots(id INTEGER PRIMARY KEY,lotCode TEXT,receiptId INTEGER,receiptItemId INTEGER,purchaseOrderItemId INTEGER,catalogItemId INTEGER,issueUnit TEXT,remainingQuantity NUMERIC,specificationStatus TEXT,specificationRejectedRemainingQuantity NUMERIC,issueUnitCost NUMERIC);
    CREATE TABLE inventory_lot_balances(inventoryId INTEGER,lotId INTEGER,quantity NUMERIC);
    CREATE TABLE warehouse_receipt_items(id INTEGER PRIMARY KEY,receiptId INTEGER,purchaseOrderItemId INTEGER,inventoryId INTEGER);
    CREATE TABLE delivery_documents(id INTEGER PRIMARY KEY,lotId INTEGER,deliveredToId INTEGER,inventoryTransactionId INTEGER,itemName TEXT,unit TEXT,deliveredToName TEXT);
    CREATE TABLE inventory_transactions(id INTEGER PRIMARY KEY,inventoryId INTEGER,lotId INTEGER,type TEXT,transactionType TEXT,quantity NUMERIC,unitCost NUMERIC,totalCost NUMERIC,returnId INTEGER);
    CREATE TABLE warehouse_returns(id INTEGER PRIMARY KEY,returnNumber TEXT,sourceDeliveryDocumentId INTEGER,returnedQuantity NUMERIC,createdAt TEXT);
    CREATE TABLE inventory_issue_cost_allocations(id INTEGER PRIMARY KEY,inventoryTransactionId INTEGER,inventoryId INTEGER,lotId INTEGER,deliveryNumber TEXT,beneficiarySiteId INTEGER,beneficiarySectionId INTEGER,beneficiaryAssetId INTEGER,quantity NUMERIC,lotIssueUnitCostSnapshot NUMERIC,allocatedCostTotal NUMERIC,createdAt TEXT);
    CREATE TABLE material_execution_cost_contexts(inventoryTransactionId INTEGER,executionSource TEXT,executionId INTEGER,executionItemId INTEGER,executionNumber TEXT);
    INSERT INTO users VALUES(1,'المسؤول','maintenance_manager',1),(2,'المستودع','warehouse',1),(3,'الفني','technician',1),(4,'فني آخر','technician',1);
    INSERT INTO maintenance_teams VALUES(21,'فريق الصيانة',22,1,1,1);
    INSERT INTO maintenance_team_members VALUES(21,3,1,'2026-12-01',NULL,1);
    INSERT INTO warehouses VALUES(22,'مخزن الفريق','main',1);
    INSERT INTO sites VALUES(1,'الموقع'); INSERT INTO sections VALUES(11,'القسم');
    INSERT INTO inventory VALUES(501,'مادة يدوية','INV-TEAM',22,0,'قطعة','قطعة',0,NULL);
    INSERT INTO inventory_lots VALUES(60,'LOT-TEST',40,41,7,NULL,'قطعة',0,NULL,0,99);
    INSERT INTO inventory_lot_balances VALUES(501,60,0);
    INSERT INTO delivery_documents VALUES(90,60,3,91,'مادة يدوية','قطعة','الفني');
    INSERT INTO inventory_transactions VALUES(91,501,60,'out','delivery',2,2,4,NULL);
    INSERT INTO inventory_issue_cost_allocations VALUES(1,91,501,60,'DLV-TEST',1,11,NULL,2,2,4,'2026-12-06 08:00:00');
    INSERT INTO material_execution_cost_contexts VALUES(91,'ticket_team',100,101,'MT-TEST');
  `);
  const dialect = new MySqlDialect(), queries: Array<{ sql: string; params: any[] }> = [];
  let failPhysicalRead = false, failNextPosting = false;
  const db: any = { execute: async (statement: any) => {
    const q = dialect.sqlToQuery(statement), text = q.sql.replace(/ FOR UPDATE\b/g, ""); queries.push(q);
    if (failPhysicalRead && text.includes("AS physicalPendingReturn")) throw Error("return projection unavailable");
    for (const match of text.matchAll(/\bJOIN\b[\s\S]*?\bON\b([\s\S]*?)(?=\bJOIN\b|\bWHERE\b|$)/gi))
      if (/\b(?:SELECT|EXISTS)\b/i.test(match[1])) throw Error("TiDB subquery in JOIN ON");
    if (/^\s*SELECT/i.test(text)) return [mem.prepare(text).all(...q.params), []];
    const result = mem.prepare(text).run(...q.params);
    return [{ affectedRows: Number(result.changes), insertId: Number(result.lastInsertRowid) }, []];
  }, transaction: async (work: any) => { mem.exec("BEGIN"); try { const result = await work(db); mem.exec("COMMIT"); return result; } catch (error) { mem.exec("ROLLBACK"); throw error; } } };
  const add = (id = 1, needId = 20, options: { stage?: string; used?: number | null; aggregateUsed?: number | null; returned?: number; issued?: number; round?: number; needRound?: number; teamId?: number } = {}) => {
    const { stage = "closed", used = 1, aggregateUsed = null, returned = 0, issued = 2, round = 1, needRound = round, teamId = 21 } = options;
    if (!mem.prepare("SELECT id FROM tickets WHERE id=?").get(id + 99)) {
      mem.prepare("INSERT INTO tickets(id,workflowModel,status,description,assignedToId,maintenanceResponsibleDepartment,maintenanceResponsibleManagerId,reportedById) VALUES(?,'sub_ticket','ready_for_closure','وصف',3,'maintenance_report_department_general',1,1)").run(id + 99);
      mem.prepare("INSERT INTO ticket_items VALUES(?,?,'ready_for_closure','maintenance_report_department_general',1)").run(id + 100, id + 99);
      mem.prepare("INSERT INTO ticket_material_executions VALUES(?,?,?,?,?,'تنفيذ',22,1,1,11,NULL,?,'fixed',4,?,1,'2026-12-06')").run(id, teamId, id + 99, id + 100, `MT-${id}`, stage, round);
    }
    mem.prepare("INSERT INTO ticket_material_needs VALUES(?,?,NULL,'مادة يدوية','مادة يدوية','قطعة',?,?,3,22,?,'2026-12-06')").run(needId, id, issued, aggregateUsed, needRound);
    mem.prepare("INSERT INTO ticket_material_delivery_links VALUES(?,?,90,'DLV-TEST',60,91,?,3,?,?)").run(needId, needId, issued, used, returned);
  };
  const repository = new SqlTicketTeamAssignmentRepository(async () => ({ db, tickets: {} as any }));
  const requests = new TicketTeamAssignmentService(repository);
  const writes: any[] = [];
  const writers = async () => ({ lotsEnabled: () => true, recipientReturn: async (input: any) => {
    writes.push(input);
    expect(input).toMatchObject({ sourceDeliveryDocumentId: 90, returnedQuantity: 1, returnedById: 2 });
    expect(input).not.toHaveProperty("unitCost");
    // Test posting adapter: use the immutable original delivery allocation,
    // not today's Lot price (99), then exercise the real persisted link/cost reader.
    const original = mem.prepare("SELECT lotIssueUnitCostSnapshot AS price FROM inventory_issue_cost_allocations WHERE inventoryTransactionId=91").get();
    mem.prepare("INSERT INTO warehouse_returns VALUES(92,'RTN-TEST',90,?,'2026-12-06 09:00:00')").run(input.returnedQuantity);
    mem.prepare("INSERT INTO inventory_transactions VALUES(93,501,60,'in','return',?,?,?,92)").run(input.returnedQuantity, original.price, original.price * input.returnedQuantity);
    mem.prepare("UPDATE inventory SET quantity=quantity+? WHERE id=501").run(input.returnedQuantity);
    mem.prepare("UPDATE inventory_lot_balances SET quantity=quantity+? WHERE inventoryId=501 AND lotId=60").run(input.returnedQuantity);
    if (failNextPosting) { failNextPosting = false; throw Error("return posting response lost before commit"); }
    return { returnId: 92, returnNumber: "RTN-TEST", returnedQuantity: input.returnedQuantity };
  } } as any);
  const execution = new MaintenanceTeamTicketService(new SqlExecutionStore(1, actor, {}, async () => ({ db,
    gateway: (tx, state) => new ProductionMaterialGateway(tx, state, actor, {}, writers) })));
  return { mem, db, queries, add, writes, execution,
    queue: (who = actor) => requests.warehouseRequests(who),
    failRead: () => { failPhysicalRead = true; },
    failPosting: () => { failNextPosting = true; },
    cost: async () => summarizeMaterialCosts(materialCostEvents(await readMaterialCostIssues(db, { source: "ticket", sourceId: 100 }))) };
}

describe("closed team manual material return queue", () => {
  it.each(["closed", "awaiting_review"])("keeps actual issued2/used1 pending return visible at %s with need.used=NULL", async stage => {
    const f = fixture(); f.add(1, 20, { stage });
    expect((await f.queue())[0].materialNeeds).toMatchObject([{ needId: 20, section: "returns", unit: "قطعة" }]);
    expect(f.queries).toHaveLength(4); // Existing queue reads; no new per-need queries.
  });
  it("confirms the return after team and ticket closure with fresh scope/revision, persists one original-delivery return, and credits the original cost", async () => {
    const f = fixture(); f.add(); f.mem.exec("UPDATE tickets SET status='closed'; UPDATE ticket_items SET status='closed'");
    expect((await f.cost()).net).toBe(4); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
    const c = { assignmentId: 1, expectedRevision: 4, operationKey: "confirm-return" };
    const result = await f.execution.confirmReturn(2, c, 20);
    expect(result).toMatchObject({ revision: 5, returnNumbers: ["RTN-TEST"] });
    expect(await f.execution.confirmReturn(2, c, 20)).toEqual(result);
    expect(f.writes).toHaveLength(1); expect((await f.queue())[0].materialNeeds).toEqual([]);
    expect((await f.cost()).net).toBe(2); expect((await f.cost()).returned).toBe(2);
    expect(f.mem.prepare("SELECT quantity FROM inventory WHERE id=501").get().quantity).toBe(1);
    expect(f.mem.prepare("SELECT sourceDeliveryDocumentId FROM ticket_material_return_links").get().sourceDeliveryDocumentId).toBe(90);
    expect(f.mem.prepare("SELECT COUNT(*) AS n FROM warehouse_returns").get().n).toBe(1);
  });
  it.each([
    ["stale revision", "", 2, 3],
    ["inactive actor", "UPDATE users SET isActive=0 WHERE id=2", 2, 4],
    ["foreign actor", "", 4, 4],
    ["changed recipient", "UPDATE delivery_documents SET deliveredToId=999 WHERE id=90", 2, 4],
    ["changed original Lot", "UPDATE delivery_documents SET lotId=999 WHERE id=90", 2, 4],
  ])("rejects %s at return confirmation without posting", async (_name, change, actorId, revision) => {
    const f = fixture(); f.add(); if (change) f.mem.exec(change);
    await expect(f.execution.confirmReturn(Number(actorId), { assignmentId: 1, expectedRevision: Number(revision), operationKey: "bad-return" }, 20)).rejects.toThrow();
    expect(f.writes).toHaveLength(0); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
  });
  it("rechecks usage at confirmation rather than trusting an earlier queue snapshot", async () => {
    const f = fixture(); f.add(); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
    f.mem.exec("UPDATE ticket_material_delivery_links SET usedQuantity=2");
    await expect(f.execution.confirmReturn(2, { assignmentId: 1, expectedRevision: 4, operationKey: "stale-usage" }, 20)).rejects.toThrow("لا يوجد مرتجع");
    expect(f.writes).toHaveLength(0); expect((await f.queue())[0].materialNeeds).toEqual([]);
  });
  it("rolls back a failed posting and allows the same operation key to retry once with the original cost", async () => {
    const f = fixture(); f.add(); f.failPosting();
    const c = { assignmentId: 1, expectedRevision: 4, operationKey: "retry-return" };
    await expect(f.execution.confirmReturn(2, c, 20)).rejects.toThrow("before commit");
    expect((await f.cost()).net).toBe(4); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
    expect(f.mem.prepare("SELECT COUNT(*) AS n FROM warehouse_returns").get().n).toBe(0);
    await f.execution.confirmReturn(2, c, 20); await f.execution.confirmReturn(2, c, 20);
    expect(f.mem.prepare("SELECT COUNT(*) AS n FROM warehouse_returns").get().n).toBe(1);
    expect((await f.cost()).net).toBe(2); expect((await f.queue())[0].materialNeeds).toEqual([]);
  });
  it.each<[string, number | null, number, number | null]>([
    ["unknown usage", null, 0, null],
    ["fully consumed", 2, 0, null],
    ["return already confirmed", 1, 1, null],
  ])("does not invent a closed-task return for %s", async (_name, used, returned, aggregateUsed) => {
    const f = fixture(); f.add(1, 20, { used, returned: Number(returned), aggregateUsed });
    expect((await f.queue())[0].materialNeeds).toEqual([]);
  });
  it("does not infer use for an unreported sibling delivery", async () => {
    const f = fixture(); f.add(); f.mem.exec("INSERT INTO ticket_material_delivery_links VALUES(21,20,91,'DLV-OTHER',61,92,1,3,NULL,0)");
    expect((await f.queue())[0].materialNeeds).toEqual([]);
  });
  it("preserves the legacy aggregate-use return path without manufacturing per-document usage", async () => {
    const f = fixture(); f.add(1, 20, { used: null, aggregateUsed: 1 });
    expect((await f.queue())[0].materialSections).toEqual(["returns"]);
  });
  it("keeps a previous round's pending physical return after manager return advances the current round", async () => {
    const f = fixture(); f.add(1, 20, { round: 2, needRound: 1 }); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
  });
  it("keeps zero recorded usage distinct from unknown usage", async () => {
    const f = fixture(); f.add(1, 20, { used: 0 }); expect((await f.queue())[0].materialSections).toEqual(["returns"]);
  });
  it("projects each physical return's unit for senior oversight and grants no mutation", async () => {
    const f = fixture(); f.add(); f.mem.exec("UPDATE delivery_documents SET unit='علبة'");
    const rows = await f.queue({ id: 8, role: "senior_management", active: true });
    expect(rows[0].materialNeeds?.[0]).toMatchObject({ usedQuantity: null, returnDeliveries: [{ unit: "علبة", usedQuantity: 1, quantity: 2, returnedQuantity: 0 }] });
    await expect(f.execution.confirmReturn(8, { assignmentId: 1, expectedRevision: 4, operationKey: "senior" }, 20)).rejects.toThrow();
    expect(f.writes).toHaveLength(0);
  });
  it.each(["technician", "it_member", "delegate", "accountant", "observer"])("keeps warehouse-return access denied to %s", async role => {
    const f = fixture(); f.add(); await expect(f.queue({ id: 3, role, active: true })).rejects.toThrow(); expect(f.queries).toHaveLength(0);
  });
  it("keeps large queue enrichment bounded when more than1000 physical needs have pending returns", async () => {
    const f = fixture();
    for (let id = 1; id <= 200; id++) for (let n = 0; n < 6; n++) f.add(id, id * 10 + n);
    const queue = await f.queue(); expect(queue).toHaveLength(200); expect(queue.flatMap(row => row.materialNeeds || [])).toHaveLength(1200);
    expect(f.queries).toHaveLength(4); expect(Math.max(...f.queries.map(q => q.params.length))).toBeLessThanOrEqual(500);
    expect(f.queries.every(q => /^\s*SELECT/.test(q.sql))).toBe(true);
  });
  it("propagates a queue infrastructure failure rather than hiding pending returns", async () => {
    const f = fixture(); f.add(); f.failRead(); await expect(f.queue()).rejects.toThrow("return projection unavailable");
  });
});
