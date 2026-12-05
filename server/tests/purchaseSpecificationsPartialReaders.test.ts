import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { loadOperationalStock } from "../services/operational-issues/stock-procurement";
import { issueInventoryBook } from "../services/inventory-book-issue";
import { specificationHeldReceiptSql } from "../pmv2/materials/specification-purchase-coverage";
import { purchaseSpecificationsDatabase } from "./fixtures/purchaseSpecificationsDatabase";
import { seedSpecificationReceipt } from "./fixtures/purchaseSpecificationsSeed";

vi.mock("../services/operational-issues/issue-reference", () => ({
  executionRows: async (db: any, query: any) => (await db.execute(query))[0],
}));

let f: ReturnType<typeof purchaseSpecificationsDatabase>;
beforeEach(() => {
  f = purchaseSpecificationsDatabase();
  f.memory.exec("ALTER TABLE inventory ADD COLUMN isFrozen INTEGER DEFAULT 0");
  seedSpecificationReceipt(f, { quantity: 20, status: "partial" });
  f.memory.exec("UPDATE inventory_lots SET specificationRejectedQuantity=9,specificationRejectedRemainingQuantity=9 WHERE id=1");
});
afterEach(() => f.close());
const line = { id: 1, catalogItemId: 9000, unit: "قطعة" } as any;
async function held() {
  const [rows] = await f.db.execute(sql`SELECT ${specificationHeldReceiptSql({ receiptItemId: sql`ri.id`, inventoryId: sql`ri.inventoryId`, receivedQuantity: sql`ri.receivedQuantity` })} AS held FROM warehouse_receipt_items ri WHERE ri.id=4001`);
  return Number(rows[0].held);
}

describe("Partial specification stock readers retain the approved share", () => {
  it("plans FIFO for only the eleven approved units and rejects twelve before the physical writer", async () => {
    f.memory.exec("CREATE TABLE catalog_items(id INTEGER PRIMARY KEY); INSERT INTO catalog_items VALUES(9000)");
    f.memory.function("JSON_UNQUOTE", (value: any) => value);
    const deliver = vi.fn(async (line: any) => ({ quantity: line.deliveryQty, lotId: 1 }));
    const input = { warehouseId: 1, catalogItemId: 9000, deliveryUnit: "قطعة", deliveryQty: 12, deliveredToId: 32, operationKey: "partial-fifo-12" };
    await expect(issueInventoryBook(f.db, input, 32, deliver)).rejects.toThrow();
    expect(deliver).not.toHaveBeenCalled();
    const result = await issueInventoryBook(f.db, { ...input, deliveryQty: 11, operationKey: "partial-fifo-11" }, 32, deliver);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][0]).toMatchObject({ inventoryId: 2001, deliveryQty: 11, lotTrackingToken: "CMMS-LOT-1" });
    expect(result.deliveries).toEqual([{ quantity: 11, lotId: 1 }]);
  });
  it("offers eleven of twenty without interpreting the nine reserved units as inconsistent lot data", async () => {
    const [stock] = await loadOperationalStock(f.db, [line], false, 1);
    expect(stock).toMatchObject({ totalQuantity: 11, needsReview: false, lots: [{ lotId: 1, inventoryId: 2001, quantity: 11 }] });
    expect(await held()).toBe(9);
    expect(f.memory.prepare("SELECT originalQuantity,remainingQuantity FROM inventory_lots WHERE id=1").get()).toEqual({ originalQuantity: 20, remainingQuantity: 20 });
  });
  it("keeps the reserve at the receipt inventory after the eleven approved units transfer to a team", async () => {
    f.memory.exec("UPDATE inventory SET quantity=9 WHERE id=2001; UPDATE inventory_lot_balances SET quantity=9 WHERE lotId=1");
    f.insert("warehouses", { id: 2, type: "branch", isActive: 1, nameAr: "الفريق" });
    f.insert("inventory", { id: 2002, warehouseId: 2, linkedItemId: 9000, quantity: 11, unit: "قطعة", issueUnit: "قطعة", isFrozen: 0 });
    f.insert("inventory_lot_balances", { lotId: 1, inventoryId: 2002, quantity: 11 });
    const [main] = await loadOperationalStock(f.db, [line], false, 1);
    const [team] = await loadOperationalStock(f.db, [line], false, 2);
    expect(main).toMatchObject({ totalQuantity: 0, needsReview: false, lots: [] });
    expect(team).toMatchObject({ totalQuantity: 11, needsReview: false, lots: [{ inventoryId: 2002, quantity: 11 }] });
    expect(await held()).toBe(9);
  });
  it("expresses partial held coverage in purchase units and preserves fractional conversion", async () => {
    f.memory.exec("UPDATE warehouse_receipt_items SET receivedQuantity=10,purchaseUnit='علبة' WHERE id=4001; UPDATE inventory_lots SET purchaseUnit='علبة',conversionFactor=2 WHERE id=1");
    expect(await held()).toBe(4.5);
  });
  it.each(["pending", "rejected"])("preserves the old full %s hold and its full receipt coverage", async state => {
    f.memory.prepare("UPDATE inventory_lots SET specificationStatus=? WHERE id=1").run(state);
    const [stock] = await loadOperationalStock(f.db, [line], false, 1);
    expect(stock).toMatchObject({ totalQuantity: 0, needsReview: false, lots: [] });
    expect(await held()).toBe(20);
  });
  it("releases exhausted partial reserve without losing the remaining approved stock", async () => {
    f.memory.exec("UPDATE inventory SET quantity=11 WHERE id=2001; UPDATE inventory_lot_balances SET quantity=11 WHERE lotId=1; UPDATE inventory_lots SET remainingQuantity=11,specificationRejectedRemainingQuantity=0 WHERE id=1");
    const [stock] = await loadOperationalStock(f.db, [line], false, 1);
    expect(stock).toMatchObject({ totalQuantity: 11, needsReview: false, lots: [{ quantity: 11 }] });
    expect(await held()).toBe(0);
  });
  it("fails closed on partial stock whose receipt origin cannot be proved", async () => {
    f.memory.exec("UPDATE inventory_lots SET receiptItemId=9999 WHERE id=1");
    const [stock] = await loadOperationalStock(f.db, [line], false, 1);
    expect(stock).toMatchObject({ totalQuantity: 0, lots: [] });
  });
});
