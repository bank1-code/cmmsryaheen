import { sql } from "drizzle-orm";
import { filterSpecificationLots } from "../../services/purchase-specification-guards";
import { readScopeChunks } from "../../_core/authz/read-batch";

/** Bounded list enrichment: one stock query and one lot query per <=500 IDs. */
export async function physicalInventoryAvailabilities(db: any, ids: number[]) {
  const result = new Map<number, Awaited<ReturnType<typeof physicalInventoryAvailability>>>();
  await readScopeChunks(ids, async chunk => {
    const inIds = sql.join(chunk.map(id => sql`${id}`), sql`, `);
    const [stocks] = await db.execute(sql`SELECT i.id,i.warehouseId,i.itemName,i.internalCode,i.linkedItemId,i.quantity,
      COALESCE(NULLIF(i.issueUnit,''),i.unit) AS unit,i.isFrozen,w.isActive
      FROM inventory i INNER JOIN warehouses w ON w.id=i.warehouseId WHERE i.id IN (${inIds})`);
    const [balances] = await db.execute(sql`SELECT b.inventoryId,b.lotId AS id,l.lotCode,l.trackingToken,b.quantity,l.createdAt,l.issueUnit AS unit,COALESCE(l.purchaseOrderItemId,ri.purchaseOrderItemId) AS purchaseOrderItemId,COALESCE(l.purchaseOrderId,r.purchaseOrderId) AS purchaseOrderId
      FROM inventory_lot_balances b INNER JOIN inventory_lots l ON l.id=b.lotId
      LEFT JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId LEFT JOIN warehouse_receipts r ON r.id=ri.receiptId
      WHERE b.inventoryId IN (${inIds}) AND b.quantity>0 ORDER BY l.createdAt,l.id`);
    const eligible = await filterSpecificationLots(db, Array.isArray(balances) ? balances : [], (lot: any) => Number(lot.id));
    const byInventory = new Map<number, any[]>();
    for (const lot of eligible) { const id = Number(lot.inventoryId); const list = byInventory.get(id) ?? []; list.push(lot); byInventory.set(id, list); }
    for (const row of Array.isArray(stocks) ? stocks : []) {
      if (Number(row.isActive) !== 1 || Number(row.isFrozen) !== 0) continue;
      const unit = String(row.unit || "").trim();
      const lots = (byInventory.get(Number(row.id)) ?? []).filter(lot => String(lot.unit || unit).trim() === unit).map(lot => ({
        id: Number(lot.id), lotCode: String(lot.lotCode), trackingToken: String(lot.trackingToken), quantity: Number(lot.quantity), createdAt: String(lot.createdAt), purchaseOrderId: lot.purchaseOrderId == null ? null : Number(lot.purchaseOrderId), purchaseOrderItemId: lot.purchaseOrderItemId == null ? null : Number(lot.purchaseOrderItemId),
      }));
      result.set(Number(row.id), { inventoryId: Number(row.id), warehouseId: Number(row.warehouseId), itemName: String(row.itemName), code: row.internalCode,
        catalogItemId: row.linkedItemId == null ? null : Number(row.linkedItemId), unit,
        availableQuantity: Math.min(Number(row.quantity), lots.reduce((sum, lot) => sum + lot.quantity, 0)), ambiguous: false, lotsRequired: true, lots });
    }
    return [];
  });
  return result;
}

export async function physicalInventoryAvailability(db: any, inventoryId: number, warehouseId: number) {
  const [result] = await db.execute(sql`SELECT i.id,i.itemName,i.internalCode,i.linkedItemId,i.quantity,
    COALESCE(NULLIF(i.issueUnit,''),i.unit) AS unit,i.isFrozen,w.isActive
    FROM inventory i INNER JOIN warehouses w ON w.id=i.warehouseId
    WHERE i.id=${inventoryId} AND i.warehouseId=${warehouseId}`);
  const row = Array.isArray(result) ? result[0] : null;
  if (!row || Number(row.isActive) !== 1 || Number(row.isFrozen) !== 0) throw Error("سجل المخزون المحدد غير متاح في مخزن الفريق");
  const [balances] = await db.execute(sql`SELECT b.lotId AS id,l.lotCode,l.trackingToken,b.quantity,l.createdAt,
    COALESCE(NULLIF(l.issueUnit,''),${String(row.unit || "")}) AS unit,COALESCE(l.purchaseOrderItemId,ri.purchaseOrderItemId) AS purchaseOrderItemId,COALESCE(l.purchaseOrderId,r.purchaseOrderId) AS purchaseOrderId
    FROM inventory_lot_balances b INNER JOIN inventory_lots l ON l.id=b.lotId
    LEFT JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId LEFT JOIN warehouse_receipts r ON r.id=ri.receiptId
    WHERE b.inventoryId=${inventoryId} AND b.quantity>0 ORDER BY l.createdAt,l.id`);
  const eligible = await filterSpecificationLots(db, Array.isArray(balances) ? balances : [], (lot: any) => Number(lot.id));
  const unit = String(row.unit || "").trim();
  const lots = eligible.filter((lot: any) => String(lot.unit || "").trim() === unit).map((lot: any) => ({
    id: Number(lot.id), lotCode: String(lot.lotCode), trackingToken: String(lot.trackingToken),
    quantity: Number(lot.quantity), createdAt: String(lot.createdAt), purchaseOrderId: lot.purchaseOrderId == null ? null : Number(lot.purchaseOrderId), purchaseOrderItemId: lot.purchaseOrderItemId == null ? null : Number(lot.purchaseOrderItemId),
  }));
  return { inventoryId, warehouseId, itemName: String(row.itemName), code: row.internalCode as string | null,
    catalogItemId: row.linkedItemId == null ? null : Number(row.linkedItemId), unit,
    availableQuantity: Math.min(Number(row.quantity), lots.reduce((sum, lot) => sum + lot.quantity, 0)),
    ambiguous: false, lotsRequired: true, lots };
}
