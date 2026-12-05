import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const fixture = vi.hoisted(() => ({ db: null as any, stock: null as any, otherStocks: [] as any[], delivery: null as any, replacements: [] as any[], issue: vi.fn(), returned: vi.fn() }));
vi.mock("../_core/db/client", () => ({ getDb: async () => fixture.db }));
vi.mock("../_core/db/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("../pmv2/audit/service", () => ({ writePmv2AuditWithDb: vi.fn() }));
vi.mock("../pmv2/translation-queue", () => ({ queuePmv2Translation: vi.fn() }));
vi.mock("../pmv2/materials/physical-inventory", () => ({
  physicalInventoryAvailability: async (_: any, id: number, warehouse: number) => {
    const stock = [fixture.stock, ...fixture.otherStocks].find(row => row.inventoryId === id && row.warehouseId === warehouse);
    if (!stock) throw Error("wrong inventory scope");
    return stock;
  },
  physicalInventoryAvailabilities: async () => new Map([fixture.stock, ...fixture.otherStocks].map(stock => [stock.inventoryId, stock])),
}));
vi.mock("../pmv2/materials/replacement-coverage", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual, loadPmv2Replacements: async () => new Map([[200, fixture.replacements]]), loadPmv2ReplacementStock: async (_: any, replacements: any[]) => new Map(replacements.flatMap(({plan}) => [fixture.stock, ...fixture.otherStocks].flatMap(stock => stock.lots.filter((lot: any) => plan.lots.some((source: any) => source.lotId === lot.id)).map((lot: any) => [`${stock.warehouseId}:${lot.id}`, { lotId: lot.id, inventoryId: stock.inventoryId, warehouseId: stock.warehouseId, catalogItemId: stock.catalogItemId, unit: stock.unit, quantity: lot.quantity, lotCode: lot.lotCode, trackingToken: lot.trackingToken }])))), assertPmv2CompensationSettled: async () => {} };
});
vi.mock("../pmv2/adapters/current-system", () => ({
  Pmv2ExternalReferenceError: class extends Error {},
  currentCatalogAdapter: { getItemsByIds: async () => [] },
  currentPurchaseAdapter: { getOrdersByIds: async () => [], getItemsByIds: async () => [] },
  currentWarehouseAdapter: { requireActiveWarehouse: async () => ({ id: 20 }), requireSingleActiveMainWarehouse: async () => ({ id: 10 }) },
  currentInventoryAdapter: {},
  currentMaintenanceTargetAdapter: { listSections: async () => [{ id: 5, siteId: 4, name: "section" }] },
  currentInventoryIssueAdapter: { issueDelivery: (...args: any[]) => fixture.issue(...args) },
  currentDeliveryAdapter: { getDeliveryByNumber: async () => fixture.delivery },
  currentRecipientReturnAdapter: { createReturn: (...args: any[]) => fixture.returned(...args) },
}));

import { pmv2MaterialIdentityResolutionService } from "../pmv2/materials/material-identity-resolution-service";
import { pmv2TeamIssueHandoffService } from "../pmv2/materials/team-issue-handoff-service";
import { pmv2WarehousePurchaseHandoffService } from "../pmv2/materials/warehouse-purchase-handoff-service";

const dialect = new MySqlDialect();
const params = (condition: any): any[] => condition ? dialect.sqlToQuery(condition).params : [];
let actions: any[], usages: any[], purchaseLinks: any[], request: any, context: any, id: number;
function makeDb() {
  const db: any = {
    transaction: async (work: any) => work(db),
    execute: async (query: any) => {
      const rendered = dialect.sqlToQuery(query);
      if (/SELECT id FROM users/.test(rendered.sql)) return [[{ id: 1 }]];
      if (rendered.sql.includes("FROM pmv2_material_purchase_links") && !rendered.sql.includes("SELECT k.id")) return [purchaseLinks];
      if (rendered.sql.includes("FROM inventory_lots l")) return [[fixture.stock.lots[0]]];
      return [[]];
    },
    select: (fields: any) => {
      let table = "", condition: any;
      const chain: any = {
        from(t: any) { table = getTableName(t); return chain; }, innerJoin() { return chain; }, leftJoin() { return chain; },
        where(c: any) { condition = c; return chain; }, orderBy() { return chain; }, limit() { return chain; }, for() { return chain; },
        then(resolve: any, reject: any) {
          try {
            let result: any[] = [];
            const p = params(condition);
            if (table === "pmv2_material_request_items") result = [{ ...context, ...request }];
            else if (table === "pmv2_task_items") result = [{ id: 100, status: context.itemStatus }];
            else if (table === "pmv2_program_targets") result = [{ siteId: 4, sectionId: 5, assetId: null }];
            else if (table === "users" || /actor/i.test(table)) result = [{ id: p.includes(2) ? 2 : 1, name: "executor", role: "owner", isActive: 1 }];
            else if (table === "pmv2_team_members") result = [{ teamId: 30, userId: 2, userName: "technician" }];
            else if (table === "pmv2_item_actions") {
              const action = p.find(value => typeof value === "string" && /^(material_|submit_)/.test(value));
              result = actions.filter(row => !action || row.action === action);
              // Queries identifying a concrete action include ID before taskItemId.
              if (p.length && typeof p[0] === "number" && p[0] !== 100) result = result.filter(row => row.id === p[0]);
              result = [...result].reverse().map(row => ({ ...context, ...row, actionId: row.id, requesterUserId: row.performedById }));
            }
            else if (table === "pmv2_material_usages") result = usages;
            return Promise.resolve(result).then(resolve, reject);
          } catch (error) { return Promise.reject(error).then(resolve, reject); }
        },
      }; return chain;
    },
    insert: (t: any) => ({ values: async (value: any) => {
      const n = ++id;
      if (getTableName(t) === "pmv2_item_actions") actions.push({ id: n, ...value });
      if (getTableName(t) === "pmv2_material_usages") usages.push(value);
      if (getTableName(t) === "pmv2_material_purchase_links") purchaseLinks.push(value);
      return [{ insertId: n }];
    } }),
    update: (t: any) => ({ set: (value: any) => ({ where: async () => {
      if (getTableName(t) === "pmv2_material_request_items") Object.assign(request, value);
      if (getTableName(t) === "pmv2_task_items" && value.status) context.itemStatus = value.status;
    } }) }),
  }; return db;
}

beforeEach(() => {
  vi.stubEnv("CATALOG_ENABLED", "false");
  id = 1000; usages = []; purchaseLinks = []; fixture.delivery = null; fixture.replacements = []; fixture.otherStocks = [];
  context = { requestItemId: 200, requestId: 201, catalogItemId: null, itemNameSnapshot: "requested description", unitSnapshot: "حبة", requestedQuantity: "3",
    status: "waiting_warehouse", issuedToTeamQuantity: "0", receivedWarehouseQuantity: "0", taskItemId: 100, taskId: 101, taskNumber: "PM-1", taskStatus: "waiting_material", itemStatus: "waiting_material", itemResult: "needs_material", teamId: 30, teamCode: "T", teamWarehouseId: 20, programTargetId: 40, visitId: 50, requestedById: 2, taskItemTitle: "check" };
  request = { id: 200, catalogItemId: null, status: "waiting_warehouse", requestedQuantity: "3", issuedToTeamQuantity: "0" };
  actions = [{ id: 60, taskItemId: 100, visitId: 50, action: "material_route_decision", performedById: 2, note: JSON.stringify({ version: 1, catalogOptional: true, route: "material_request", catalogItemId: null, itemNameSnapshot: "requested description", requestedQuantity: 3, unit: "حبة", teamWarehouseId: 20, inventoryId: null, availableQuantity: 0, shortageQuantity: 3, lotsRequired: true, materialRequestId: 201, materialRequestItemId: 200 }) }];
  fixture.stock = { inventoryId: 700, warehouseId: 20, itemName: "physical item", code: "ST-700", catalogItemId: null, unit: "حبة", availableQuantity: 5, ambiguous: false, lotsRequired: true, lots: [{ id: 800, lotCode: "LOT-800", trackingToken: "token", quantity: 5, createdAt: "2026-12-05" }] };
  fixture.db = makeDb();
  fixture.issue.mockReset().mockImplementation(async (input: any) => {
    const lot = [fixture.stock, ...fixture.otherStocks].flatMap(stock => stock.lots).find(lot => lot.trackingToken === input.lotTrackingToken);
    const number = 900 + (fixture.issue.mock.calls.length - 1) * 10;
    fixture.delivery = { id: number, deliveryNumber: `DLV-${number}`, inventoryId: input.inventoryId, warehouseId: 20, catalogItemId: null, inventoryTransactionId: number + 1, inventoryLotId: lot.id, lotCode: lot.lotCode, deliveredToId: input.deliveredToId, quantity: input.quantity, unit: input.unit, executionSource: "pmv2", executionId: 101, executionItemId: 100 };
    return { deliveryNumber: `DLV-${number}`, deliveryDocumentId: number, inventoryTransactionId: number + 1, lotId: lot.id, quantity: input.quantity, unit: input.unit };
  });
  fixture.returned.mockReset().mockImplementation(async (input: any) => ({ returnId: 950, returnNumber: "RTN-950", sourceDeliveryDocumentId: 900, lotId: 800, lotCode: "LOT-800", returnedQuantity: input.returnedQuantity }));
});
afterEach(() => vi.unstubAllEnvs());

describe("PMV2 physical identity without Catalog", () => {
  it("selects an exact stock leaf, issues with trace, consumes and returns against the original delivery", async () => {
    vi.stubEnv("CATALOG_ENABLED", "true"); // requests created while hidden survive reactivation
    const selected = await pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 });
    expect(request.status).toBe("cancelled"); // historical request retained, superseded by the stock route
    const queue = await pmv2TeamIssueHandoffService.listReadyToIssueQueue();
    expect(queue).toHaveLength(1); expect(queue[0].catalogItemId).toBeNull(); expect(queue[0].inventoryId).toBe(700);
    await pmv2TeamIssueHandoffService.issueReadyRequirement(1, { routeDecisionActionId: selected.routeDecisionActionId, deliveredToId: 2, selection: { mode: "fifo" } });
    expect(fixture.issue).toHaveBeenCalledWith(expect.objectContaining({ inventoryId: 700, quantity: 3, unit: "حبة", lotTrackingToken: "token" }), fixture.db);
    const completion = await pmv2TeamIssueHandoffService.listCompletionMaterials(2, 101, 100);
    expect(completion[0].physicalParts[0].deliveryDocumentId).toBe(900);
    const declaration = await pmv2TeamIssueHandoffService.declareConsumptionWithDb(fixture.db, 2, 101, 100, 50, [{ catalogItemId: null, routeDecisionActionId: selected.routeDecisionActionId, usedQuantity: 2, physicalUsages: [{ deliveryDocumentId: 900, usedQuantity: 2 }] }]);
    expect(declaration.hasPhysicalReturns).toBe(true);
    await pmv2TeamIssueHandoffService.confirmPendingReturn(1, { declarationActionId: declaration.declarations[0].declarationActionId });
    expect(fixture.returned).toHaveBeenCalledWith(expect.objectContaining({ sourceDeliveryDocumentId: 900, returnedQuantity: 1 }), fixture.db);
    expect(usages[0]).toMatchObject({ catalogItemId: null, inventoryTransactionId: 901, inventoryLotId: 800, deliveryDocumentId: 900, usedQuantity: "2.000" });
  });
  it("rejects the wrong warehouse, wrong unit and insufficient physical stock before posting", async () => {
    await expect(pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 999 })).rejects.toThrow();
    fixture.stock.unit = "علبة";
    await expect(pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 })).rejects.toThrow(/وحدة/);
    fixture.stock.unit = "حبة"; fixture.stock.availableQuantity = 1;
    await expect(pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 })).rejects.toThrow(/كامل/);
    expect(fixture.issue).not.toHaveBeenCalled();
  });
  it("consumes and returns a different-unit approved replacement with both catalog IDs null after reactivation", async () => {
    purchaseLinks.push({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501 });
    fixture.stock.unit = "قطعة"; fixture.stock.availableQuantity = 6;
    fixture.stock.lots[0] = { ...fixture.stock.lots[0], quantity: 6, purchaseOrderId: 600, purchaseOrderItemId: 601 };
    fixture.replacements = [{ requestItemId: 200, maximumOriginalQuantity: 3, plan: {
      planId: 300, caseId: 301, sourceItemId: 501, sourcePurchaseOrderId: 500, sourceTicketId: null, sourceTicketItemId: null,
      sourceCatalogItemId: null, sourceUnit: "حبة", originalUnit: "حبة", quantityCovered: "3.000", originalQuantityCovered: "3.000",
      replacementItemId: 601, replacementPurchaseOrderId: 600, catalogItemId: null, itemName: "different replacement",
      replacementUnit: "قطعة", orderUnit: "قطعة", replacementQuantity: "6.000", orderQuantity: "6.000",
      lots: [{ lotId: 800, trackingToken: "token", unit: "قطعة", issueUnit: "قطعة", quantity: "6.000", originalQuantity: "6.000" }],
    } }];
    vi.stubEnv("CATALOG_ENABLED", "true");
    const selected = await pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 });
    const [candidate] = await pmv2TeamIssueHandoffService.listReadyToIssueQueue();
    expect(candidate.requiredQuantity).toBe(3); expect(candidate.unit).toBe("حبة");
    expect(candidate.fulfillmentAllocations[0]).toMatchObject({ replacementPlanId: 300, quantity: 6, originalQuantity: 3, unit: "قطعة" });
    await pmv2TeamIssueHandoffService.issueReadyRequirement(1, { routeDecisionActionId: selected.routeDecisionActionId, deliveredToId: 2, selection: { mode: "fifo" } });
    expect(fixture.issue.mock.calls[0][0]).toMatchObject({ inventoryId: 700, quantity: 6, unit: "قطعة", lotTrackingToken: "token" });
    const declaration = await pmv2TeamIssueHandoffService.declareConsumptionWithDb(fixture.db, 2, 101, 100, 50, [{ catalogItemId: null, routeDecisionActionId: selected.routeDecisionActionId, usedQuantity: 2, physicalUsages: [{ deliveryDocumentId: 900, usedQuantity: 4 }] }]);
    await pmv2TeamIssueHandoffService.confirmPendingReturn(1, { declarationActionId: declaration.declarations[0].declarationActionId });
    expect(fixture.returned).toHaveBeenCalledWith(expect.objectContaining({ sourceDeliveryDocumentId: 900, returnedQuantity: 2 }), fixture.db);
    expect(usages[0]).toMatchObject({ catalogItemId: null, materialRequestItemId: 200, usedQuantity: "4.000", unitSnapshot: "قطعة", deliveryDocumentId: 900 });
    expect(context.requestedQuantity).toBe("3");
  });
  it("rejects unrelated same-unit stock even when a linked purchase has completed", async () => {
    purchaseLinks.push({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501, status: "delivered_to_warehouse" });
    fixture.stock.lots[0].purchaseOrderId = 600; fixture.stock.lots[0].purchaseOrderItemId = 601;
    await expect(pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 })).rejects.toThrow(/دفعات/);
    expect(fixture.issue).not.toHaveBeenCalled();
  });
  it("resolves and issues mixed original stock plus a different-unit approved replacement from another inventory leaf", async () => {
    context.requestedQuantity = "5"; request.requestedQuantity = "5";
    const original = JSON.parse(actions[0].note); original.requestedQuantity = 5; original.shortageQuantity = 5; actions[0].note = JSON.stringify(original);
    purchaseLinks.push({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501 });
    fixture.stock.availableQuantity = 2; fixture.stock.lots[0] = { ...fixture.stock.lots[0], quantity: 2, purchaseOrderId: 500, purchaseOrderItemId: 501 };
    fixture.otherStocks = [{ ...fixture.stock, inventoryId: 900, unit: "قطعة", availableQuantity: 6, lots: [{ id: 801, quantity: 6, lotCode: "ALT-801", trackingToken: "alt-token", purchaseOrderId: 600, purchaseOrderItemId: 601 }] }];
    fixture.replacements = [{ requestItemId: 200, maximumOriginalQuantity: 3, plan: { planId: 300, caseId: 301, sourceItemId: 501, sourcePurchaseOrderId: 500, sourceCatalogItemId: null, sourceUnit: "حبة", originalUnit: "حبة", quantityCovered: "3", originalQuantityCovered: "3", replacementItemId: 601, replacementPurchaseOrderId: 600, catalogItemId: null, itemName: "different replacement", replacementUnit: "قطعة", orderUnit: "قطعة", replacementQuantity: "6", orderQuantity: "6", lots: [{ lotId: 801, trackingToken: "alt-token", unit: "قطعة", issueUnit: "قطعة", quantity: "6", originalQuantity: "6" }] } }];
    const selected = await pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 });
    const [candidate] = await pmv2TeamIssueHandoffService.listReadyToIssueQueue();
    expect(candidate.fulfillmentAllocations.map((allocation: any) => [allocation.inventoryId, allocation.quantity, allocation.originalQuantity])).toEqual([[700, 2, 2], [900, 6, 3]]);
    await pmv2TeamIssueHandoffService.issueReadyRequirement(1, { routeDecisionActionId: selected.routeDecisionActionId, deliveredToId: 2, selection: { mode: "fifo" } });
    expect(fixture.issue.mock.calls.map(([input]) => [input.inventoryId, input.quantity, input.unit])).toEqual([[700, 2, "حبة"], [900, 6, "قطعة"]]);
  });
  it("issues only original purchase lots preserved by a transfer to team stock", async () => {
    purchaseLinks.push({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501, status: "delivered_to_warehouse" });
    fixture.stock.lots[0].purchaseOrderId = 500; fixture.stock.lots[0].purchaseOrderItemId = 501;
    fixture.stock.lots.push({ ...fixture.stock.lots[0], id: 801, quantity: 99, purchaseOrderId: 600, purchaseOrderItemId: 601, trackingToken: "unrelated-token" });
    const selected = await pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 });
    const queue = await pmv2TeamIssueHandoffService.listReadyToIssueQueue();
    expect(queue[0].availableLotOptions.map((lot: any) => lot.lotId)).toEqual([800]);
    await pmv2TeamIssueHandoffService.issueReadyRequirement(1, { routeDecisionActionId: selected.routeDecisionActionId, deliveredToId: 2, selection: { mode: "fifo" } });
    expect(fixture.issue).toHaveBeenCalledTimes(1);
    expect(fixture.issue.mock.calls[0][0].lotTrackingToken).toBe("token");
  });
  it("rechecks purchase provenance at the locked issue boundary before the stock writer", async () => {
    purchaseLinks.push({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501 });
    fixture.stock.lots[0].purchaseOrderId = 500; fixture.stock.lots[0].purchaseOrderItemId = 501;
    const selected = await pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 });
    const [candidate] = await pmv2TeamIssueHandoffService.listReadyToIssueQueue();
    fixture.stock.lots[0].purchaseOrderItemId = 999; // stale list snapshot cannot authorize a later write
    await expect((pmv2TeamIssueHandoffService as any).issueSelectedRequirement(fixture.db, 1, { mode: "fifo" }, candidate, 2)).rejects.toThrow(/مصدر دفعات/);
    expect(fixture.issue).not.toHaveBeenCalled();
    expect(selected.inventoryId).toBe(700);
  });
  it("creates a source-linked text purchase atomically without stock matching or an invented catalog ID, including after reactivation", async () => {
    vi.stubEnv("CATALOG_ENABLED", "true");
    const prepared = await pmv2WarehousePurchaseHandoffService.prepareAtomicPurchaseCreation(fixture.db, { requestItemId: 200, purchaseItem: { catalogItemId: null, quantity: 3, unit: "حبة" } });
    expect(prepared.handoff.catalogItemId).toBeNull();
    expect(prepared.handoff.availableMainQuantity).toBe(0); // no name-based stock identity
    await expect(pmv2WarehousePurchaseHandoffService.prepareAtomicPurchaseCreation(fixture.db, { requestItemId: 200, purchaseItem: { catalogItemId: 40, quantity: 3, unit: "حبة" } })).rejects.toThrow();
    await expect(pmv2WarehousePurchaseHandoffService.prepareAtomicPurchaseCreation(fixture.db, { requestItemId: 200, purchaseItem: { catalogItemId: null, quantity: 3, unit: "علبة" } })).rejects.toThrow();
    await expect(pmv2WarehousePurchaseHandoffService.prepareAtomicPurchaseCreation(fixture.db, { requestItemId: 200, purchaseItem: { catalogItemId: null, quantity: 2, unit: "حبة" } })).rejects.toThrow();
    await pmv2WarehousePurchaseHandoffService.linkAtomicCreatedPurchase(fixture.db, 1, { requestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501, poNumber: "PR-500", purchaseItemQuantity: 3, linkedQuantity: prepared.linkedQuantity, remainingRequestQuantity: 3, availableMainQuantity: 0 });
    expect(purchaseLinks[0]).toMatchObject({ materialRequestItemId: 200, purchaseOrderId: 500, purchaseOrderItemId: 501, linkedQuantity: "3.000" });
  });
  it("preserves normal mode by rejecting direct inventory resolution when Catalog is enabled", async () => {
    vi.stubEnv("CATALOG_ENABLED", "true");
    const note = JSON.parse(actions[0].note); delete note.catalogOptional; actions[0].note = JSON.stringify(note);
    await expect(pmv2MaterialIdentityResolutionService.resolveInventory(1, { requestItemId: 200, inventoryId: 700 })).rejects.toThrow();
  });
});
