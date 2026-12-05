import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sql, and, eq, gte } from "drizzle-orm";
import * as schema from "../../drizzle/schema";
import { calculateMovementTotal, normalizeInventoryQuantity } from "../_core/inventory-costing";
import { consumeInventoryLotForIssue, resolveInventoryLotForSupplierReturn } from "../_core/inventory-lots";
import { specificationFixture, seedSpecificationReceipt, specificationPeople } from "./fixtures/purchaseSpecificationsSeed";

// Execute the canonical native return against disposable SQL without importing
// its application's database provider or initializing the live environment.
const source = ts.createSourceFile("supplier-return.ts", readFileSync("server/_core/db/warehouse-returns.ts", "utf8"), ts.ScriptTarget.Latest, true);
const node = source.statements.find(value => ts.isFunctionDeclaration(value) && value.name?.text === "createLotAwareSupplierReturn");
if (!node) throw Error("Canonical supplier return writer missing");
const code = ts.transpileModule(`(${node.getText(source).replace(/^export /, "")})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

let f: ReturnType<typeof specificationFixture>;
let documents: any[];
let failDocument: boolean;
beforeEach(() => {
  f = specificationFixture();
  documents = [];
  failDocument = false;
  // Native writer columns are local to this test; keep the shared fixture narrow.
  f.memory.exec(`
    ALTER TABLE warehouse_returns ADD COLUMN purchaseOrderId INTEGER;
    ALTER TABLE warehouse_returns ADD COLUMN purchaseOrderItemId INTEGER;
    ALTER TABLE warehouse_returns ADD COLUMN inventoryId INTEGER;
    ALTER TABLE warehouse_returns ADD COLUMN reason TEXT;
    ALTER TABLE warehouse_returns ADD COLUMN returnedById INTEGER;
    ALTER TABLE inventory_transactions ADD COLUMN returnId INTEGER;
    ALTER TABLE inventory_transactions ADD COLUMN invoiceNumber TEXT;
    ALTER TABLE purchase_order_items ADD COLUMN returnedQuantity NUMERIC DEFAULT 0;
    ALTER TABLE purchase_order_items ADD COLUMN returnReason TEXT;
    ALTER TABLE purchase_order_items ADD COLUMN returnedAt TEXT;
    ALTER TABLE inventory ADD COLUMN updatedAt TEXT;
  `);
  seedSpecificationReceipt(f, { quantity: 20 });
  f.memory.exec("UPDATE warehouse_receipt_items SET lineTotal='250.0000' WHERE id=4001");
});
afterEach(() => f.close());

function returnToSupplier(quantity = 9, specificationId: number | undefined = 1) {
  const actual = vm.runInNewContext(code, {
    ...schema, sql, and, eq, gte, calculateMovementTotal, normalizeInventoryQuantity,
    getDb: async () => f.db,
    getUserById: async (id: number) => f.get("users", id),
    getInventoryItemById: async (id: number) => f.get("inventory", id),
    getPOItemById: async (id: number) => f.get("purchase_order_items", id),
    consumeInventoryLotForIssue, resolveInventoryLotForSupplierReturn,
    getNextReturnNumber: async () => "RTN-PARTIAL-1",
    createReturnDocument: async (data: any) => {
      if (failDocument) throw Error("return document failed");
      documents.push(data);
      return { insertId: 1 };
    },
  });
  return actual({ trackingToken: "LOT-1", warehouseId: 1, returnedQuantity: quantity,
    reason: "المقاس غير مطابق", returnedById: 32, specificationId });
}

const matchPartially = () => f.service.decide(specificationPeople.construction, {
  id: 1, revision: 0, decision: "rejected", rejectedQuantity: 9, notes: "المقاس غير مطابق",
});

describe("Native supplier return of a partially rejected receipt", () => {
  it("returns exactly nine, retaining eleven accepted units and the original twenty-unit invoice and lot", async () => {
    const receipt = f.get("warehouse_receipts", 3001);
    const receiptItem = f.get("warehouse_receipt_items", 4001);
    await matchPartially();
    f.queries.length = 0;
    const result = await returnToSupplier();
    const stockLock = f.queries.findIndex(row => /SELECT id FROM inventory WHERE id\s*=.*FOR UPDATE/.test(row.sql));
    const lotLock = f.queries.findIndex(row => /FROM inventory_lots WHERE id=.*FOR UPDATE/.test(row.sql));
    expect(stockLock).toBeGreaterThanOrEqual(0);
    expect(lotLock).toBeGreaterThan(stockLock);
    expect(result).toMatchObject({ returnedQuantity: 9, lotId: 1, inventoryId: 2001,
      receiptId: 3001, purchaseOrderId: 10, purchaseOrderItemId: 1001,
      unitCostUsed: 12.5, returnValue: 112.5, lotRemainingInWarehouse: 11, lotRemainingTotal: 11 });
    expect(f.get("inventory", 2001)).toMatchObject({ quantity: 11, averageCost: 12.5, totalCostValue: 137.5 });
    expect(f.get("inventory_lots", 1)).toMatchObject({ originalQuantity: 20, remainingQuantity: 11,
      specificationStatus: "partial", specificationRejectedQuantity: 9, specificationRejectedRemainingQuantity: 0,
      receiptId: 3001, receiptItemId: 4001, trackingToken: "CMMS-LOT-1", issueUnitCost: 12.5 });
    expect(f.memory.prepare("SELECT quantity FROM inventory_lot_balances WHERE lotId=1").get()).toEqual({ quantity: 11 });
    expect(f.get("warehouse_receipts", 3001)).toEqual(receipt);
    expect(f.get("warehouse_receipt_items", 4001)).toEqual(receiptItem);
    expect(f.get("purchase_order_items", 1001)).toMatchObject({ quantity: 20, returnedQuantity: 9 });
    expect(f.memory.prepare("SELECT lotId,receiptId,returnedQuantity FROM warehouse_returns").all()).toEqual([{ lotId: 1, receiptId: 3001, returnedQuantity: 9 }]);
    expect(f.memory.prepare("SELECT type,quantity,totalCost,transactionType,returnId FROM inventory_transactions").all()).toEqual([
      { type: "out", quantity: 9, totalCost: 112.5, transactionType: "return", returnId: result.returnId },
    ]);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ returnedQuantity: 9, receiptNumber: "WR-3001", invoiceNumber: "INV-123", returnId: result.returnId });
    expect((await f.service.rejectedReturns(specificationPeople.warehouse, {})).rows).toEqual([]);
  });

  it("rejects a stale specification form after all rejected units were returned without touching the accepted eleven", async () => {
    await matchPartially();
    await returnToSupplier();
    const before = f.snapshot();
    await expect(returnToSupplier()).rejects.toThrow(/الكمية المرفوضة لم تعد متاحة/);
    expect(f.snapshot()).toEqual(before);
    expect(f.get("inventory_lots", 1).specificationRejectedRemainingQuantity).toBe(0);
    expect(documents).toHaveLength(1);
  });

  it("refuses a ten-unit return while nine units are reserved, before any aggregate or source document changes", async () => {
    await matchPartially();
    const before = f.snapshot();
    await expect(returnToSupplier(10)).rejects.toThrow(/الكمية تتجاوز/);
    expect(f.snapshot()).toEqual(before);
    expect(f.get("inventory_lots", 1)).toMatchObject({ remainingQuantity: 20, specificationRejectedRemainingQuantity: 9 });
    expect(documents).toEqual([]);
  });

  it("rolls back the reserve, lot, aggregate, PO returned counter and movement if the final document fails", async () => {
    await matchPartially();
    const before = f.snapshot();
    const beforeLot = f.get("inventory_lots", 1);
    failDocument = true;
    await expect(returnToSupplier()).rejects.toThrow("return document failed");
    expect(f.snapshot()).toEqual(before);
    expect(f.get("inventory_lots", 1)).toEqual(beforeLot);
    expect(documents).toEqual([]);
  });
});
