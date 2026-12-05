import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { router } from "../_core/trpc";
import { businessRpcAllowed } from "../../shared/business-role-policy";
import { canAccessReturnsCenter, canCreateReturn, getReturnsCenterPanels } from "../../shared/returns-center";
import { createPurchaseSpecificationsRouter } from "../routers/purchase/specifications.router";
import { specificationFixture, seedSpecificationReceipt, specificationPeople as people } from "./fixtures/purchaseSpecificationsSeed";

let f: ReturnType<typeof specificationFixture>;
beforeEach(() => {
  f = specificationFixture();
  seedSpecificationReceipt(f, { quantity: 20, status: "partial" });
  f.memory.exec("UPDATE inventory_lots SET specificationRejectedQuantity=9,specificationRejectedRemainingQuantity=9 WHERE id=1");
});
afterEach(() => f.close());
const call = (actor: any) => router({ purchaseSpecifications: createPurchaseSpecificationsRouter(f.ports) })
  .createCaller({ user: actor, authenticatedUser: actor, req: {}, res: {} } as any).purchaseSpecifications;

describe("Senior returns oversight uses warehouse data without warehouse actions", () => {
  it("opens the same four panels while retaining the warehouse-only new-return grant", () => {
    expect(canAccessReturnsCenter(people.senior.role)).toBe(true);
    expect(getReturnsCenterPanels(people.senior.role)).toEqual(getReturnsCenterPanels(people.warehouse.role));
    expect(getReturnsCenterPanels(people.senior.role)).toEqual(["suppliers", "materials", "specifications", "documents"]);
    expect(canCreateReturn(people.senior.role)).toBe(false);
    expect(canCreateReturn(people.warehouse.role)).toBe(true);
  });
  it("grants only the named read RPCs, keeping direct mutation calls denied even for a creator", () => {
    for (const path of ["supplierReturns.status", "supplierReturns.list", "returnDocuments.list", "purchaseSpecifications.status", "purchaseSpecifications.rejectedReturns", "purchaseSpecifications.rejectedReturnSource", "ticketTeamAssignments.warehouseRequests", "pmv2.warehouse.pendingReturns", "operationalIssues.list", "operationalIssues.detail"])
      expect(businessRpcAllowed(people.senior, "query", path), path).toBe(true);
    for (const path of ["supplierReturns.create", "supplierReturns.command", "supplierReturns.chooseReplacement", "supplierReturns.cancelAfterRefund", "supplierReturns.confirmRefund", "warehouseReturns.create", "warehouseReturns.createRecipientReturn", "purchaseSpecifications.decide", "pmv2.warehouse.confirmPendingReturn", "ticketTeamExecution.returnMaterial", "operationalIssues.returnMaterial"])
      expect(businessRpcAllowed(people.senior, "mutation", path), path).toBe(false);
    for (const path of ["supplierReturns.create", "supplierReturns.chooseReplacement", "supplierReturns.cancelAfterRefund", "warehouseReturns.create", "warehouseReturns.createRecipientReturn", "pmv2.warehouse.confirmPendingReturn", "operationalIssues.returnMaterial"])
      expect(businessRpcAllowed(people.warehouse, "mutation", path), path).toBe(true);
    expect(businessRpcAllowed(people.senior, "mutation", "returnDocuments.incrementPrint")).toBe(true);
    expect(businessRpcAllowed(people.senior, "mutation", "purchaseOrders.create")).toBe(true);
    expect(businessRpcAllowed(people.senior, "mutation", "purchaseOrders.approveManagement")).toBe(true);
  });
  it("reads the rejected projection directly without granting its ordinary parent PO scope", async () => {
    f.scope.set(35, new Set());
    const result = await call(people.senior).rejectedReturns({});
    expect(result.rows[0]).toMatchObject({ id: 1, status: "partial", quantity: 20, rejectedQuantity: 9, remainingReturnableQuantity: 9, canOpenOrder: false });
    expect(await call(people.senior).rejectedReturnSource({ id: 1 })).toMatchObject({ id: 1, canOpenOrder: false, remainingReturnableQuantity: 9 });
    const ordinary = await f.ports.readGuard(people.senior, [f.get("purchase_orders", 10)]);
    expect(() => ordinary(f.get("purchase_orders", 10))).toThrow();
    expect(f.readGuard.mock.calls.every(([actor]) => actor.role === "senior_management")).toBe(true);
    await expect(call(people.senior).decide({ id: 1, revision: 0, decision: "approved" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("keeps another non-senior role's failed scope denied", async () => {
    f.scope.set(32, new Set());
    expect((await call(people.warehouse).rejectedReturns({})).rows).toEqual([]);
    await expect(call(people.warehouse).rejectedReturnSource({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it.each(["inactive", "role", "missing"]) ("refreshes the senior identity after the current %s change", async change => {
    await call(people.senior).rejectedReturns({});
    if (change === "inactive") f.memory.exec("UPDATE users SET isActive=0 WHERE id=35");
    if (change === "role") f.memory.exec("UPDATE users SET role='delegate' WHERE id=35");
    if (change === "missing") f.memory.exec("DELETE FROM users WHERE id=35");
    await expect(call(people.senior).rejectedReturns({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(call(people.senior).rejectedReturnSource({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("propagates parent authorization infrastructure errors instead of publishing a fake empty scope", async () => {
    f.readGuard.mockRejectedValue(Error("fixture parent scope unavailable"));
    await expect(call(people.senior).rejectedReturns({})).rejects.toThrow("fixture parent scope unavailable");
    await expect(call(people.senior).rejectedReturnSource({ id: 1 })).rejects.toThrow("fixture parent scope unavailable");
  });
  it("does not offer a forged or missing receipt as oversight data", async () => {
    f.memory.exec("UPDATE warehouse_receipts SET status='draft' WHERE id=3001");
    expect((await call(people.senior).rejectedReturns({})).rows).toEqual([]);
    await expect(call(people.senior).rejectedReturnSource({ id: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("batches the visible rejected parents and photos without impersonating warehouse", async () => {
    for (let id = 2; id <= 100; id++) seedSpecificationReceipt(f, { id, orderId: id + 100, status: "rejected" });
    f.scope.set(35, new Set());
    const result = await call(people.senior).rejectedReturns({ page: 1, pageSize: 50 });
    expect(result.total).toBe(100); expect(result.rows).toHaveLength(50);
    expect(f.queries).toHaveLength(5);
    expect(f.readGuard).toHaveBeenCalledTimes(1);
    expect(f.readGuard.mock.calls[0][0]).toMatchObject(people.senior);
    expect(f.readGuard.mock.calls[0][1]).toHaveLength(50);
    expect(result.rows.every(row => row.canOpenOrder === false)).toBe(true);
  });
});
