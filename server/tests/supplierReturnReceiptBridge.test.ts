import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { linkReplacementReceipt } from "../supplier-return-followup/receipt-bridge";

function fixture(overrides: Record<string, unknown> = {}, receivedInventoryId = 101, sourcePatch: Record<string, unknown> = {}, originalLotInSelectedStock = false) {
  const writes: string[] = [];
  const plan = { id: 7, caseId: 3, status: "purchased", purchaseOrderId: 50, purchaseOrderItemId: 70,
    replacementQuantity: "2.000", replacementUnit: "قطعة", originalQuantityCovered: "2.000", returnedUnit: "قطعة",
    creditAllocationSettlementId: 15, fundingSettlementId: 16, additionalFunding: "20.0000", handoverStatus: "accepted", caseRevision: 4, caseClosedAt: null, catalogItemId: 501, originalInventoryId: 100, originalReceiptInventoryId: 100, originalLotId: 63, originalInternalCode: "INV-A", resolution: "change_item", ...overrides };
  const tx: any = { async execute(query: any) {
    const { sql: text } = new MySqlDialect().sqlToQuery(query);
    if (text.startsWith("SELECT DATABASE()")) return [[{ databaseName: "copycmms2" }]];
    if (text.includes("FROM supplier_return_replacement_plans p")) return [[plan]];
    if (text.includes("FROM supplier_return_replacement_links")) return [[{ received: "0.000", compensated: "0.000" }]];
    if (text.includes("FROM inventory_lots l")) return [[{ id: 62, actualInventoryId: receivedInventoryId, actualInternalCode: "INV-B", ...sourcePatch }]];
    if (text.startsWith("SELECT id FROM inventory_lot_balances")) return [originalLotInSelectedStock ? [{ id: 1 }] : []];
    if (/^(INSERT|UPDATE)/.test(text)) { writes.push(text); return text.startsWith("INSERT") ? [{ insertId: 30 }] : [{ affectedRows: 1 }]; }
    throw Error(text);
  } };
  return { tx, plan, writes };
}
const receipt = { purchaseOrderId: 50, purchaseOrderItemId: 70, receiptId: 60, receiptItemId: 61,
  lotId: 62, quantityInOrderUnits: "2.000", orderUnit: "قطعة" };

describe("replacement receipt link uses existing stock receipt", () => {
  it("saves exactly one provenance link and completes approved funding", async () => {
    const f = fixture();
    expect(await linkReplacementReceipt(f.tx, 8, receipt)).toBe(true);
    expect(f.writes.filter(text => text.startsWith("INSERT INTO supplier_return_replacement_links"))).toHaveLength(1);
    expect(f.writes.filter(text => text.includes("UPDATE supplier_return_settlements"))).toHaveLength(2);
    expect(f.writes.some(text => text.includes("UPDATE supplier_return_replacement_plans SET status='received'"))).toBe(true);
    expect(f.writes.some(text => text.includes("UPDATE supplier_return_cases SET closedAt=CURRENT_TIMESTAMP"))).toBe(true);
    expect(f.writes.filter(text => text.startsWith("INSERT INTO supplier_return_events"))).toHaveLength(1);
    expect(f.writes.some(text => /inventory_transactions|inventory_lots|UPDATE inventory/.test(text))).toBe(false);
  });
  it("rejects a partial receipt because the current PO item receipt can only be confirmed once", async () => {
    const f = fixture();
    await expect(linkReplacementReceipt(f.tx, 8, { ...receipt, quantityInOrderUnits: "1.000" })).rejects.toThrow("كاملة");
    expect(f.writes).toHaveLength(0);
  });
  it("rejects a mismatched order, unit or stale plan before writing", async () => {
    const f = fixture();
    await expect(linkReplacementReceipt(f.tx, 8, { ...receipt, purchaseOrderId: 51 })).rejects.toThrow();
    await expect(linkReplacementReceipt(f.tx, 8, { ...receipt, orderUnit: "كرتون" })).rejects.toThrow();
    f.plan.status = "received";
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).rejects.toThrow();
    expect(f.writes).toHaveLength(0);
  });
});


describe("manual different-material receipt keeps original and replacement stock separate", () => {
  it.each(["change_item", "refund"])("rejects %s into original A inventory before any plan/funding finalization", async resolution => {
    const f = fixture({ catalogItemId: null, resolution }, 100);
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).rejects.toThrow("سجل مخزون مستقل");
    expect(f.writes).toHaveLength(0);
    expect(f.plan.status).toBe("purchased");
  });
  it("rejects original main stock when the returned source is a transferred branch leaf", async () => {
    const f = fixture({ catalogItemId: null, originalInventoryId: 200, originalReceiptInventoryId: 100 }, 100);
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).rejects.toThrow("سجل مخزون مستقل");
    expect(f.writes).toHaveLength(0);
  });
  it.each([
    { source: { actualInternalCode: "INV-A" }, lot: false, plan: {} },
    { source: {}, lot: true, plan: {} },
    { source: { actualInventoryCatalogItemId: 44 }, lot: false, plan: { originalLotCatalogItemId: 44 } },
  ])("rejects another leaf proven to belong to original material by stable code, lot or positive catalog identity", async row => {
    const f = fixture({ catalogItemId: null, ...row.plan }, 300, row.source, row.lot);
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).rejects.toThrow("سجل مخزون مستقل");
    expect(f.writes).toHaveLength(0);
  });
  it("accepts an explicitly selected existing distinct B stock leaf and completes the same financial cycle", async () => {
    const f = fixture({ catalogItemId: null }, 101);
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).resolves.toBe(true);
    expect(f.writes.filter(text => text.startsWith("INSERT INTO supplier_return_replacement_links"))).toHaveLength(1);
    expect(f.writes.some(text => text.includes("UPDATE supplier_return_cases SET closedAt"))).toBe(true);
  });
  it("preserves same-item replenishment and catalog-linked receipt behavior", async () => {
    for (const plan of [{ catalogItemId: null, resolution: "same_item" }, { catalogItemId: 501, resolution: "change_item" }]) {
      const f = fixture(plan, 100);
      await expect(linkReplacementReceipt(f.tx, 8, receipt)).resolves.toBe(true);
    }
  });
  it.each([0, -1, NaN])("fails closed if the actual stock record proof is invalid: %s", async receivedInventoryId => {
    const f = fixture({ catalogItemId: null }, receivedInventoryId);
    await expect(linkReplacementReceipt(f.tx, 8, receipt)).rejects.toThrow("تعذر التحقق");
    expect(f.writes).toHaveLength(0);
  });
  it("propagates rejection through the enclosing receipt transaction so preceding stock writes are rolled back", async () => {
    let committed = { originalStock: 5, replacementLots: [] as number[], receiptRows: [] as number[] };
    const transaction = async (work: (state: typeof committed) => Promise<void>) => {
      const next = structuredClone(committed);
      await work(next);
      committed = next;
    };
    const f = fixture({ catalogItemId: null }, 100);
    await expect(transaction(async state => {
      // The canonical receipt writer has already acted inside this same transaction.
      state.originalStock += 2; state.replacementLots.push(62); state.receiptRows.push(61);
      await linkReplacementReceipt(f.tx, 8, receipt);
    })).rejects.toThrow("سجل مخزون مستقل");
    expect(committed).toEqual({ originalStock: 5, replacementLots: [], receiptRows: [] });
    expect(f.writes).toHaveLength(0);
  });
});
