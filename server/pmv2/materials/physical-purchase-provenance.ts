import { sql } from "drizzle-orm";
import { readScopeChunks } from "../../_core/authz/read-batch";

export type PhysicalPurchaseSource = { purchaseOrderId: number; purchaseOrderItemId: number };

/** Links are read afresh per RPC or transaction; purchase completion never removes provenance. */
export async function loadPhysicalPurchaseSources(db: any, requestItemIds: number[]) {
  const byRequest = new Map<number, PhysicalPurchaseSource[]>();
  await readScopeChunks(requestItemIds, async ids => {
    const [rows] = await db.execute(sql`SELECT materialRequestItemId,purchaseOrderId,purchaseOrderItemId
      FROM pmv2_material_purchase_links WHERE materialRequestItemId IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})`);
    if (!Array.isArray(rows)) throw Error("تعذر التحقق من مصدر شراء احتياج المواد");
    for (const row of rows) {
      const id = Number(row.materialRequestItemId), list = byRequest.get(id) ?? [];
      list.push({ purchaseOrderId: Number(row.purchaseOrderId), purchaseOrderItemId: Number(row.purchaseOrderItemId) });
      byRequest.set(id, list);
    }
    return [];
  });
  return byRequest;
}

/** A transfer preserves the same Lot ID and its original PO/receipt lineage. */
export function restrictPhysicalStockToPurchase<T extends { availableQuantity: number; lots: Array<{ quantity: number; purchaseOrderId?: number | null; purchaseOrderItemId?: number | null }> }>(stock: T, sources: PhysicalPurchaseSource[]): T {
  let budget = stock.availableQuantity;
  const lots = stock.lots.filter(lot => sources.length === 0 || sources.some(source => source.purchaseOrderId === lot.purchaseOrderId && source.purchaseOrderItemId === lot.purchaseOrderItemId))
    .map(lot => { const quantity = Math.max(0, Math.min(lot.quantity, budget)); budget -= quantity; return { ...lot, quantity }; }).filter(lot => lot.quantity > 0);
  return { ...stock, lots, availableQuantity: lots.reduce((sum, lot) => sum + lot.quantity, 0) };
}

/** Recovery may run after the source balance reached zero: inspect immutable Lot lineage. */
export async function assertPhysicalLotPurchaseSource(db: any, requestItemId: number, lotId: number) {
  const sources = (await loadPhysicalPurchaseSources(db, [requestItemId])).get(requestItemId) ?? [];
  if (!sources.length) return;
  const [rows] = await db.execute(sql`SELECT COALESCE(l.purchaseOrderItemId,ri.purchaseOrderItemId) AS purchaseOrderItemId,
    COALESCE(l.purchaseOrderId,r.purchaseOrderId) AS purchaseOrderId
    FROM inventory_lots l LEFT JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId
    LEFT JOIN warehouse_receipts r ON r.id=ri.receiptId WHERE l.id=${lotId}`);
  if (!Array.isArray(rows) || rows.length !== 1 || !sources.some(source => source.purchaseOrderId === Number(rows[0].purchaseOrderId) && source.purchaseOrderItemId === Number(rows[0].purchaseOrderItemId)))
    throw Error("دفعة الصرف لا تتبع بند الشراء المرتبط باحتياج PMV2");
}
