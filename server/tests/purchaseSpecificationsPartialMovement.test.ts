import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { specificationFixture, seedSpecificationReceipt } from "./fixtures/purchaseSpecificationsSeed";
import { applyInventoryLotCountAdjustment, consumeInventoryLotForIssue, moveInventoryLotBalanceForTransfer, resolveInventoryLotForIssue, resolveInventoryLotForSupplierReturn } from "../_core/inventory-lots";
import { assertSpecificationLotMovement, filterSpecificationLots, specificationAvailableQuantity, specificationAvailableSql } from "../services/purchase-specification-guards";

let f: ReturnType<typeof specificationFixture>;
beforeEach(() => {
  f = specificationFixture(); seedSpecificationReceipt(f, { quantity: 20, status: "partial" });
  f.memory.exec("UPDATE inventory_lots SET specificationRejectedQuantity=9,specificationRejectedRemainingQuantity=9 WHERE id=1");
});
afterEach(() => f.close());
const issue = (quantity: number, inventoryId = 2001, kind: "issue" | "supplier_return" | "disposal" = "issue") =>
  f.db.transaction((tx: any) => consumeInventoryLotForIssue({ tx, inventoryId, trackingToken: "LOT-1", quantity, specificationMovementKind: kind }));

describe("Partial matching availability and atomic physical movement", () => {
  it.each(["issue", "transfer", "disposal"] as const)("permits eleven and refuses twelve for %s without releasing the rejected nine", async kind => {
    expect(await assertSpecificationLotMovement(f.db, { lotId: 1, kind, inventoryId: 2001, quantity: 11 })).toBe(11);
    await expect(assertSpecificationLotMovement(f.db, { lotId: 1, kind, inventoryId: 2001, quantity: 12 })).rejects.toThrow(/الكمية/);
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 20, specificationRejectedRemainingQuantity: 9 });
  });
  it("keeps physical resolution separate from the quantity available for issue or supplier return", async () => {
    expect(await resolveInventoryLotForIssue({ tx: f.db, trackingToken: "LOT-1", inventoryId: 2001 })).toMatchObject({ balanceQuantity: 20, remainingQuantity: 20, availableQuantity: 11 });
    expect(await resolveInventoryLotForSupplierReturn({ tx: f.db, trackingToken: "LOT-1", warehouseId: 1 })).toMatchObject({ balanceQuantity: 20, availableQuantity: 9 });
    expect(await filterSpecificationLots(f.db, [{ lotId: 1, inventoryId: 2001, quantity: 20 }])).toEqual([{ lotId: 1, inventoryId: 2001, quantity: 11, availableQuantity: 11 }]);
    expect(await filterSpecificationLots(f.db, [{ lotId: 1, quantity: 20 }])).toEqual([]);
  });
  it("keeps the nine reserved at the original receipt while all eleven transferred units remain usable at the team", async () => {
    f.insert("inventory", { id: 9999, warehouseId: 2, linkedItemId: 9000, quantity: 0, unit: "قطعة" });
    await f.db.transaction((tx: any) => moveInventoryLotBalanceForTransfer({ tx, trackingToken: "LOT-1", fromWarehouseId: 1, fromInventoryId: 2001, toInventoryId: 9999, quantity: 11 }));
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 20, specificationRejectedRemainingQuantity: 9 });
    await expect(issue(1)).rejects.toThrow(/الكمية/);
    await expect(issue(1, 9999, "supplier_return")).rejects.toThrow(/الكمية/);
    expect(await issue(11, 9999)).toMatchObject({ remainingQuantity: 9, balanceQuantity: 0 });
    expect(f.get("inventory_lots", 1).specificationRejectedRemainingQuantity).toBe(9);
  });
  it("returns only the reserved nine first, then preserves ordinary supplier returns after the reserve is exhausted", async () => {
    await expect(issue(10, 2001, "supplier_return")).rejects.toThrow(/الكمية/);
    expect(await issue(9, 2001, "supplier_return")).toMatchObject({ remainingQuantity: 11, balanceQuantity: 11 });
    expect(f.get("inventory_lots", 1)).toMatchObject({ originalQuantity: 20, specificationRejectedQuantity: 9, specificationRejectedRemainingQuantity: 0, specificationStatus: "partial" });
    expect(await issue(11, 2001, "supplier_return")).toMatchObject({ remainingQuantity: 0 });
    expect(f.get("inventory_lots", 1).specificationRejectedRemainingQuantity).toBe(0);
  });
  it("does not reinterpret a stale rejected-return submission as an ordinary return after another user returned the rejected nine", async () => {
    await issue(9, 2001, "supplier_return");
    await expect(f.db.transaction((tx: any) => consumeInventoryLotForIssue({ tx, inventoryId: 2001, trackingToken: "LOT-1", quantity: 9,
      specificationMovementKind: "supplier_return", specificationId: 1 }))).rejects.toThrow();
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 11, specificationRejectedRemainingQuantity: 0 });
    expect(await issue(9, 2001, "supplier_return")).toMatchObject({ remainingQuantity: 2 });
  });
  it("rolls back the reserve and physical balances when a later lot update fails", async () => {
    f.memory.exec("CREATE TRIGGER reserve_failure BEFORE UPDATE OF specificationRejectedRemainingQuantity ON inventory_lots BEGIN SELECT RAISE(ABORT,'reserve failure'); END");
    await expect(issue(9, 2001, "supplier_return")).rejects.toThrow("reserve failure");
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 20, specificationRejectedRemainingQuantity: 9 });
    expect(f.memory.prepare("SELECT quantity FROM inventory_lot_balances WHERE lotId=1").get()).toEqual({ quantity: 20 });
  });
  it("serializes competing issues without consuming the reserve", async () => {
    const outcomes = await Promise.allSettled([issue(11), issue(1)]);
    expect(outcomes.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 9, specificationRejectedRemainingQuantity: 9 });
  });
  it("does not let a later negative count adjustment consume reserved rejected stock", async () => {
    await expect(f.db.transaction((tx: any) => applyInventoryLotCountAdjustment({ tx, inventoryId: 2001, lotId: 1, expectedBalanceQuantity: 20, countedQuantity: 8 }))).rejects.toThrow(/الجرد/);
    expect(f.get("inventory_lots", 1).remainingQuantity).toBe(20);
  });
  it("fails closed when a partial lot loses its receipt origin", async () => {
    f.memory.exec("UPDATE inventory_lots SET receiptItemId=NULL WHERE id=1");
    await expect(issue(1)).rejects.toThrow(/الكمية/);
  });
  it.each(["issue", "supplier_return"] as const)("matches the SQL availability projection to the pure %s rule", async kind => {
    for (const held of [9, 0]) {
      f.memory.prepare("UPDATE inventory_lots SET specificationRejectedRemainingQuantity=? WHERE id=1").run(held);
      const [[row]] = await f.db.execute(sql`SELECT ${specificationAvailableSql("l", sql`${2001}`, sql`${20}`, kind)} AS available FROM inventory_lots l WHERE id=1`);
      expect(Number(row.available)).toBe(specificationAvailableQuantity({ specificationStatus: "partial", balanceQuantity: 20, remainingQuantity: 20, specificationRejectedRemainingQuantity: held, inventoryId: 2001, receiptInventoryId: 2001 }, kind));
    }
  });
});
