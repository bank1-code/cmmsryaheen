import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { specificationFixture, seedSpecificationReceipt, specificationPeople as people } from "./fixtures/purchaseSpecificationsSeed";

let f: ReturnType<typeof specificationFixture>;
beforeEach(() => { f = specificationFixture(); seedSpecificationReceipt(f, { quantity: 20 }); });
afterEach(() => f.close());
const reject = (quantity: number, notes = "المقاس غير مطابق") => ({ id: 1, revision: 0, decision: "rejected" as const, rejectedQuantity: quantity, notes });

describe("Partial specification decision preserves the received physical lot", () => {
  it.each([4, 9, 19])("rejects only %s of twenty, approving the remainder without changing stock, source, cost or QR", async quantity => {
    const stock = f.snapshot(), lot = f.get("inventory_lots", 1);
    const result = await f.service.decide(people.construction, reject(quantity));
    expect(result).toEqual({ id: 1, status: "partial", revision: 1, rejectedQuantity: quantity, approvedQuantity: Math.round((20 - quantity) * 1000) / 1000 });
    expect(f.snapshot()).toEqual(stock);
    expect(f.get("inventory_lots", 1)).toMatchObject({ ...lot, specificationStatus: "partial", specificationRevision: 1,
      specificationRejectedQuantity: quantity, specificationRejectedRemainingQuantity: quantity,
      specificationReviewedAt: expect.any(String), specificationReviewedById: people.construction.id, specificationNotes: "المقاس غير مطابق" });
    expect(f.memory.prepare("SELECT COUNT(*) AS n FROM inventory_lots").get()).toEqual({ n: 1 });
    expect((await f.service.list(people.construction, {})).rows).toEqual([]);
    expect((await f.service.rejectedReturns(people.warehouse, {})).rows[0]).toMatchObject({ id: 1, quantity: 20,
      rejectedQuantity: quantity, rejectedRemainingQuantity: quantity, remainingReturnableQuantity: quantity, receiptId: 3001, receiptItemId: 4001 });
    const source = await f.service.rejectedReturnSource(people.warehouse, 1);
    expect(source).toMatchObject({ inventoryId: 2001, trackingToken: "CMMS-LOT-1", remainingReturnableQuantity: quantity });
    const audit = f.memory.prepare("SELECT * FROM audit_logs").get() as any;
    expect(audit.userId).toBe(31);
    expect(JSON.parse(audit.newValues)).toMatchObject({ status: "partial", receivedQuantity: 20, rejectedQuantity: quantity,
      approvedQuantity: Math.round((20 - quantity) * 1000) / 1000, quantity, unit: "قطعة" });
  });
  it("removes an exhausted partial rejected quantity from the return queue while preserving the decision", async () => {
    await f.service.decide(people.construction, reject(9));
    f.memory.exec("UPDATE inventory_lots SET specificationRejectedRemainingQuantity=0,remainingQuantity=11 WHERE id=1; UPDATE inventory_lot_balances SET quantity=11 WHERE lotId=1");
    expect((await f.service.rejectedReturns(people.warehouse, {})).rows).toEqual([]);
    await expect(f.service.rejectedReturnSource(people.warehouse, 1)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "partial", specificationRejectedQuantity: 9 });
  });
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.0001, 1.1234])("rejects invalid decision quantity %s without changing any data", async quantity => {
    const before = f.get("inventory_lots", 1);
    await expect(f.service.decide(people.construction, reject(quantity))).rejects.toThrow();
    expect(f.get("inventory_lots", 1)).toEqual(before);
    expect(f.memory.prepare("SELECT * FROM audit_logs").all()).toEqual([]);
  });
  it("denies a rejection greater than the received quantity and requires a reason for partial rejection", async () => {
    await expect(f.service.decide(people.construction, reject(21))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(f.service.decide(people.construction, reject(1.5))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(f.service.decide(people.construction, reject(9, "  "))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "pending", specificationRejectedRemainingQuantity: 0 });
  });
  it("continues whole-lot approval and old-client rejection without introducing partial stock", async () => {
    await f.service.decide(people.construction, { id: 1, revision: 0, decision: "approved", rejectedQuantity: 9 });
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "approved", specificationRejectedQuantity: 0 });
    seedSpecificationReceipt(f, { id: 2, quantity: 20 });
    await f.service.decide(people.construction, { id: 2, revision: 0, decision: "rejected" });
    expect(f.get("inventory_lots", 2)).toMatchObject({ specificationStatus: "rejected", specificationRejectedQuantity: 20, specificationRejectedRemainingQuantity: 20 });
  });
  it.each(["balance", "remaining", "transferred", "stock"]) ("refuses a partial decision after the %s changed", async kind => {
    if (kind === "balance") f.memory.exec("UPDATE inventory_lot_balances SET quantity=19 WHERE lotId=1");
    if (kind === "remaining") f.memory.exec("UPDATE inventory_lots SET remainingQuantity=19 WHERE id=1");
    if (kind === "stock") f.memory.exec("UPDATE inventory SET quantity=19 WHERE id=2001");
    if (kind === "transferred") f.insert("inventory_lot_balances", { lotId: 1, inventoryId: 9999, quantity: 1 });
    await expect(f.service.decide(people.construction, reject(9))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "pending", specificationRejectedQuantity: 0 });
  });
  it("rolls back the reserved quantity and approval when audit insertion fails", async () => {
    const before = f.get("inventory_lots", 1);
    f.memory.exec("CREATE TRIGGER audit_failure BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit failure'); END");
    await expect(f.service.decide(people.construction, reject(9))).rejects.toThrow("audit failure");
    expect(f.get("inventory_lots", 1)).toEqual(before);
  });
  it("serializes simultaneous conflicting decisions and denies replay or reversing the partial decision", async () => {
    const outcomes = await Promise.allSettled([f.service.decide(people.construction, reject(9)), f.service.decide(people.admin, reject(4))]);
    expect(outcomes.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
    await expect(f.service.decide(people.construction, reject(9))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.service.decide(people.construction, { id: 1, revision: 1, decision: "approved" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.memory.prepare("SELECT * FROM audit_logs").all()).toHaveLength(1);
  });
  it("rechecks current user and record scope for the partial decision", async () => {
    f.scope.set(31, new Set());
    await expect(f.service.decide(people.construction, reject(9))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(f.service.decide(people.senior, reject(9))).rejects.toMatchObject({ code: "FORBIDDEN" });
    f.scope.set(31, new Set([10])); f.memory.exec("UPDATE users SET isActive=0 WHERE id=31");
    await expect(f.service.decide(people.construction, reject(9))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.get("inventory_lots", 1).specificationStatus).toBe("pending");
  });
});
