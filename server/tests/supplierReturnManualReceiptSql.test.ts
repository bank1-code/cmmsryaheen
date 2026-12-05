import { expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { purchaseSpecificationsDatabase } from "./fixtures/purchaseSpecificationsDatabase";
vi.mock("../supplier-return-followup/runtime", async load => ({
  ...await load<typeof import("../supplier-return-followup/runtime")>(), trialEnabled: async () => true,
}));
import { linkReplacementReceipt } from "../supplier-return-followup/receipt-bridge";

function fixture() {
  const f = purchaseSpecificationsDatabase();
  f.memory.exec(`
    ALTER TABLE inventory ADD COLUMN internalCode TEXT;
    CREATE TABLE supplier_return_cases(id INTEGER PRIMARY KEY,inventoryId INTEGER,lotId INTEGER,receiptId INTEGER,receiptItemId INTEGER,resolution TEXT,returnedUnit TEXT,handoverStatus TEXT,revision INTEGER,closedAt TEXT);
    CREATE TABLE supplier_return_replacement_plans(id INTEGER PRIMARY KEY,caseId INTEGER,status TEXT,purchaseOrderId INTEGER,purchaseOrderItemId INTEGER,replacementQuantity TEXT,replacementUnit TEXT,originalQuantityCovered TEXT,creditAllocationSettlementId INTEGER,fundingSettlementId INTEGER,additionalFunding TEXT,catalogItemId INTEGER,revision INTEGER);
    CREATE TABLE supplier_return_replacement_links(id INTEGER PRIMARY KEY,caseId INTEGER,purchaseOrderId INTEGER,purchaseOrderItemId INTEGER,receiptId INTEGER,receiptItemId INTEGER,lotId INTEGER,receivedQuantity TEXT,receivedUnit TEXT,compensatedOriginalQuantity TEXT,originalUnit TEXT,createdById INTEGER);
    CREATE TABLE supplier_return_settlements(id INTEGER PRIMARY KEY,caseId INTEGER,type TEXT,status TEXT,completedById INTEGER,completedAt TEXT,revision INTEGER);
    CREATE TABLE supplier_return_events(id INTEGER PRIMARY KEY,caseId INTEGER,actorId INTEGER,action TEXT,operationKey TEXT,requestHash TEXT,fromRevision INTEGER,toRevision INTEGER,beforeState TEXT,afterState TEXT,result TEXT);
  `);
  f.insert("inventory", { id: 100, warehouseId: 1, itemName: "المادة الأصلية", unit: "قطعة", issueUnit: "قطعة", quantity: 5, internalCode: "INV-A" });
  f.insert("inventory", { id: 200, warehouseId: 2, itemName: "المادة الأصلية", unit: "قطعة", issueUnit: "قطعة", quantity: 0, internalCode: "INV-A" });
  f.insert("inventory", { id: 101, warehouseId: 1, itemName: "مادة بديلة مميزة", unit: "قطعة", issueUnit: "قطعة", quantity: 0, internalCode: "INV-B" });
  f.insert("warehouse_receipts", { id: 1, status: "confirmed" });
  f.insert("warehouse_receipt_items", { id: 2, receiptId: 1, inventoryId: 100, purchaseOrderItemId: 4 });
  f.insert("inventory_lots", { id: 10, receiptId: 1, receiptItemId: 2, purchaseOrderId: 3, purchaseOrderItemId: 4 });
  f.insert("inventory_lot_balances", { id: 1, lotId: 10, inventoryId: 100, quantity: 0 });
  f.insert("inventory_lot_balances", { id: 2, lotId: 10, inventoryId: 200, quantity: 0 });
  f.insert("supplier_return_cases", { id: 3, inventoryId: 200, lotId: 10, receiptId: 1, receiptItemId: 2, resolution: "change_item", returnedUnit: "قطعة", handoverStatus: "accepted", revision: 4 });
  f.insert("supplier_return_replacement_plans", { id: 7, caseId: 3, status: "purchased", purchaseOrderId: 50, purchaseOrderItemId: 70, replacementQuantity: "2.000", replacementUnit: "قطعة", originalQuantityCovered: "2.000", creditAllocationSettlementId: 15, fundingSettlementId: 16, additionalFunding: "20.0000", catalogItemId: null, revision: 0 });
  for (const [id, type] of [[15, "credit_allocation"], [16, "additional_funding"]] as const)
    f.insert("supplier_return_settlements", { id, caseId: 3, type, status: "management_approved", revision: 1 });
  const receive = (inventoryId: number) => f.db.transaction(async (tx: any) => {
    await tx.execute(sql`UPDATE inventory SET quantity=quantity+2 WHERE id=${inventoryId}`);
    f.insert("warehouse_receipts", { id: 60, purchaseOrderId: 50, status: "confirmed" });
    f.insert("warehouse_receipt_items", { id: 61, receiptId: 60, inventoryId, purchaseOrderItemId: 70 });
    f.insert("inventory_lots", { id: 62, sourceType: "receipt", receiptId: 60, receiptItemId: 61, purchaseOrderId: 50, purchaseOrderItemId: 70 });
    f.insert("inventory_lot_balances", { id: 3, lotId: 62, inventoryId, quantity: 2 });
    return linkReplacementReceipt(tx, 8, { purchaseOrderId: 50, purchaseOrderItemId: 70, receiptId: 60, receiptItemId: 61, lotId: 62, quantityInOrderUnits: "2.000", orderUnit: "قطعة" });
  });
  return { ...f, receive };
}

it("rolls back stock, receipt, lot and financial completion if manual replacement targets original main stock after a branch return", async () => {
  const f = fixture();
  try {
    await expect(f.receive(100)).rejects.toThrow("سجل مخزون مستقل");
    expect(f.memory.prepare("SELECT quantity FROM inventory WHERE id=100").get()).toMatchObject({ quantity: 5 });
    for (const [table, condition] of [["warehouse_receipts", "id=60"], ["warehouse_receipt_items", "id=61"], ["inventory_lots", "id=62"], ["inventory_lot_balances", "lotId=62"], ["supplier_return_replacement_links", "1=1"]])
      expect(f.memory.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${condition}`).get()).toMatchObject({ n: 0 });
    expect(f.memory.prepare("SELECT status FROM supplier_return_replacement_plans WHERE id=7").get()).toMatchObject({ status: "purchased" });
    expect(f.memory.prepare("SELECT closedAt,revision FROM supplier_return_cases WHERE id=3").get()).toMatchObject({ closedAt: null, revision: 4 });
    expect(f.memory.prepare("SELECT COUNT(*) n FROM supplier_return_settlements WHERE status='completed'").get()).toMatchObject({ n: 0 });
  } finally { f.close(); }
});

it("commits an explicitly selected distinct B stock record with receipt provenance and approved financial completion", async () => {
  const f = fixture();
  try {
    await expect(f.receive(101)).resolves.toBe(true);
    expect(f.memory.prepare("SELECT quantity FROM inventory WHERE id=101").get()).toMatchObject({ quantity: 2 });
    expect(f.memory.prepare("SELECT quantity FROM inventory WHERE id=100").get()).toMatchObject({ quantity: 5 });
    expect(f.memory.prepare("SELECT lotId,compensatedOriginalQuantity FROM supplier_return_replacement_links").get()).toMatchObject({ lotId: 62, compensatedOriginalQuantity: "2.000" });
    expect(f.memory.prepare("SELECT status FROM supplier_return_replacement_plans WHERE id=7").get()).toMatchObject({ status: "received" });
    expect(f.memory.prepare("SELECT COUNT(*) n FROM supplier_return_settlements WHERE status='completed'").get()).toMatchObject({ n: 2 });
  } finally { f.close(); }
});
