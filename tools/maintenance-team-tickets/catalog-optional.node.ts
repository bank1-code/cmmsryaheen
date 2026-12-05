import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemo } from "../../server/maintenance-team-tickets/testing/fixture";
import { MaintenanceTeamTicketService } from "../../server/maintenance-team-tickets/service";
import { businessRpcAllowed } from "../../shared/business-role-policy";
import { hasMaterialPurchaseSource, materialPurchaseLines } from "../../shared/material-purchase-context";
import { remainingReturn } from "../../shared/maintenance-team-tickets/model";
import { ProductionMaterialGateway } from "../../server/routers/maintenance-teams/execution.materials";
import { MySqlDialect } from "drizzle-orm/mysql-core";

test("text need, explicitly selected inventory, physical usage and original-document return", async () => {
  const original = process.env.CATALOG_ENABLED;
  process.env.CATALOG_ENABLED = "false";
  try {
    const demo = createDemo();
    const assignment = await demo.service.assign(1, { ...(await demo.store.read()).tickets[0], teamId: 21 });
    let sequence = 0, issues = 0, returnedFrom = 0;
    const service = new MaintenanceTeamTicketService({
      read: () => demo.store.read(),
      transaction: work => demo.store.transaction((state, effects) => work(state, {
        ...effects,
        stockChoices: async (warehouseId, unit) => {
          assert.equal(warehouseId, 20); assert.equal(unit, "قطعة");
          return [{ inventoryId: 800, name: "مادة فعلية", code: "INV-800", unit, available: 3 }];
        },
        issueNeed: async (_need, input) => {
          assert.equal(input.catalogItemId, null); assert.equal(input.inventoryId, 800);
          assert.equal(input.warehouseId, 20); assert.equal(input.unit, "قطعة");
          issues++;
          return [{ deliveryId: 901, deliveryNumber: "DLV-901", lotId: 81, inventoryTransactionId: 9001,
            catalogItemId: null, warehouseId: 20, quantity: 3, unit: "قطعة", receivedById: input.receiverId }];
        },
        returnToWarehouse: async input => { returnedFrom = input.sourceDeliveryId; return { returnId: 9901, returnNumber: "RTN-9901", quantity: input.quantity }; },
      })),
    });
    const command = async (key = `manual:${++sequence}`) => ({ assignmentId: assignment.id, expectedRevision: (await demo.store.read()).assignments[0].revision, operationKey: key });
    await service.requestMaterials(3, await command(), [{ name: "وصف الفني", unit: "قطعة", quantity: 3 }], []);
    const needId = (await demo.store.read()).needs[0].id;
    assert.equal((await service.materialStockChoices(2, assignment.id, needId, ""))[0].inventoryId, 800);
    await assert.rejects(service.materialStockChoices(3, assignment.id, needId, ""), /للمستودع/);
    await assert.rejects(service.issueByWarehouse(2, await command(), needId, 5, undefined, 800));
    await demo.store.transaction(async state => { state.supplies.push({ id: 777, needId, kind: "purchase", sourceId: 123, sourceNumber: "PR-123", quantity: 3, status: "pending" }); });
    await assert.rejects(service.issueByWarehouse(2, await command(), needId, 3, { mode: "fifo" }, 800), /لم يكمل الاستلام/);
    assert.equal(issues, 0);
    assert.equal((await demo.store.read()).assignments[0].stage, "waiting_material");
    await demo.store.transaction(async state => { state.supplies[0].status = "received"; });
    const issueCommand = await command("manual:issue");
    const issued = await service.issueByWarehouse(2, issueCommand, needId, 3, { mode: "fifo" }, 800);
    assert.deepEqual(await service.issueByWarehouse(2, issueCommand, needId, 3, { mode: "fifo" }, 800), issued);
    assert.equal(issues, 1);
    assert.equal((await demo.store.read()).assignments[0].stage, "ready_to_repair");
    // Re-enabling the catalog cannot strand material already issued without one.
    process.env.CATALOG_ENABLED = "true";
    await service.submitOutcome(3, await command(), "fixed", { note: "تم الإصلاح", usages: [], physicalUsages: [{ deliveryId: 901, used: 2 }] });
    assert.equal(remainingReturn(await demo.store.read(), needId), 1);
    await service.confirmReturn(2, await command(), needId);
    assert.equal(returnedFrom, 901);
    assert.equal(remainingReturn(await demo.store.read(), needId), 0);
    assert.equal((await demo.store.read()).needs[0].catalogItemId, null);
  } finally { if (original === undefined) delete process.env.CATALOG_ENABLED; else process.env.CATALOG_ENABLED = original; }
});

test("manual stock query grants warehouse only without broadening other business roles", () => {
  const actor = (role: string) => ({ id: 2, role, isActive: 1 });
  assert.equal(businessRpcAllowed(actor("warehouse"), "query", "ticketTeamExecution.materialStockChoices"), true);
  for (const role of ["accountant", "senior_management", "executive_director", "food_warehouse_assistant"])
    assert.equal(businessRpcAllowed(actor(role), "query", "ticketTeamExecution.materialStockChoices"), false);
});

test("production manual issue locks exact inventory in the team warehouse and preserves canonical cost writer", async () => {
  const demo = createDemo();
  await demo.service.assign(1, { ...(await demo.store.read()).tickets[0], teamId: 21 });
  const snapshot = await demo.store.read();
  snapshot.needs.push({ id: 777, assignmentId: snapshot.assignments[0].id, catalogItemId: null, name: "مادة فعلية", originalName: "وصف", unit: "قطعة", requested: 3, requestedById: 3, warehouseId: 20, round: snapshot.assignments[0].materialRound, used: null });
  snapshot.supplies.push({ id: 778, needId: 777, kind: "purchase", sourceId: 123, sourceNumber: "PR-123", quantity: 3, status: "received" });
  const calls: any[] = [];
  const dialect = new MySqlDialect();
  const tx: any = { execute: async (query: any) => {
    const text = dialect.sqlToQuery(query);
    if (text.sql.includes("SELECT l.id FROM inventory_lots")) {
      assert.ok(text.sql.includes("i.id=? AND i.warehouseId=?"));
      assert.ok(text.sql.includes("l.purchaseOrderItemId IN (?) FOR UPDATE"));
      assert.equal(text.params[1], 20); assert.equal(text.params[2], 123);
      return [text.params[0] === 800 ? [{ id: 81 }] : []];
    }
    if (text.sql.includes("FROM warehouses")) return [[{ id: 20, isActive: 1 }]];
    if (text.sql.includes("FROM inventory WHERE")) {
      assert.ok(text.sql.includes("warehouseId=? AND id=?"));
      assert.ok(text.sql.endsWith("FOR UPDATE"));
      assert.deepEqual(text.params, [20, 800]);
      return [[{ id: 800, quantity: 3, issueUnit: "قطعة", unit: "قطعة", isFrozen: 0 }]];
    }
    if (text.sql.includes("FROM inventory_lot_balances")) return [[{ lotId: 81, inventoryId: 800, quantity: 3, trackingToken: "lot-81", lotCode: "LOT-81", issueUnit: "قطعة", catalogItemId: null, createdAt: "2026-12-05" }]];
    if (text.sql.includes("SELECT id,specificationStatus,purchaseOrderItemId")) return [[{ id: 81, specificationStatus: "approved", purchaseOrderItemId: null }]];
    throw new Error("Unexpected SQL: " + text.sql);
  }};
  const gateway = new ProductionMaterialGateway(tx, snapshot, { id: 2, role: "warehouse", active: true }, {}, async () => ({
    lotsEnabled: () => true,
    issue: async (input: any, transaction: any) => {
      assert.equal(transaction, tx); calls.push(input);
      return { deliveryDocumentId: 901, deliveryNumber: "DLV-901", lotId: 81, inventoryTransactionId: 9001 };
    }, transfer: async () => {}, recipientReturn: async () => {}, createPurchase: async () => {}, createItems: async () => {},
  }));
  snapshot.supplies[0].status = "pending";
  await assert.rejects(gateway.issueNeed(777, { operationKey: "pending-source", ticketId: 1001, ticketNumber: "SIM-MT-001", warehouseId: 20, catalogItemId: null, inventoryId: 800, quantity: 3, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } }), /لم يكمل الاستلام/);
  snapshot.supplies[0].status = "received";
  await assert.rejects(gateway.issueNeed(777, { operationKey: "unrelated-leaf", ticketId: 1001, ticketNumber: "SIM-MT-001", warehouseId: 20, catalogItemId: null, inventoryId: 801, quantity: 3, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } }), /دفعات طلب الشراء المرتبط/);
  assert.equal(calls.length, 0);
  const result = await gateway.issueNeed(777, { operationKey: "manual-production", ticketId: 1001, ticketNumber: "SIM-MT-001", warehouseId: 20,
    catalogItemId: null, inventoryId: 800, quantity: 3, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11, assetId: 111 } });
  assert.equal(result[0].catalogItemId, null);
  assert.equal(calls[0].inventoryId, 800);
  assert.equal(calls[0].lotTrackingToken, "lot-81");
  assert.equal(calls[0].performedById, 2);
  assert.equal(calls[0].deliveredToId, 3);
  assert.deepEqual(calls[0].costAllocations, [{ beneficiarySiteId: 1, beneficiarySectionId: 11, beneficiaryAssetId: 111, quantity: 3 }]);
  await assert.rejects(gateway.issue({ operationKey: "missing-inventory", ticketId: 1001, ticketNumber: "SIM-MT-001", warehouseId: 20,
    catalogItemId: null, quantity: 3, unit: "قطعة", receiverId: 3, location: { siteId: 1, sectionId: 11 } }));
  assert.equal(calls.length, 1);
});


test("unlisted purchase source and fixed shortage payload survive catalog reactivation", () => {
  const original = process.env.CATALOG_ENABLED;
  try {
    for (const mode of ["false", "true"]) {
      process.env.CATALOG_ENABLED = mode;
      const linked = hasMaterialPurchaseSource({ requestItemId: 41, name: "احتياج يدوي", unit: "قطعة", quantity: 3 });
      assert.equal(linked, true);
      const lines = materialPurchaseLines([{ catalogItemId: null, quantity: 7, itemName: "احتياج يدوي", unit: "قطعة" }], linked, undefined, 3);
      assert.deepEqual(lines, [{ catalogItemId: null, quantity: 3, itemName: "احتياج يدوي", unit: "قطعة" }]);
      assert.equal(materialPurchaseLines([...lines, ...lines], linked, undefined, 3).length, 0);
      assert.equal(hasMaterialPurchaseSource({ requestItemId: undefined, name: "اسم", unit: "قطعة", quantity: 3 }), false);
    }
  } finally { if (original === undefined) delete process.env.CATALOG_ENABLED; else process.env.CATALOG_ENABLED = original; }
});
