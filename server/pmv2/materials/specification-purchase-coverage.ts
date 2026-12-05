import { sql, type SQL } from "drizzle-orm";
import { specificationAvailableSql } from "../../services/purchase-specification-guards";

/** Held coverage is expressed in the original invoice unit, independently of stock transfers. */
export function specificationHeldReceiptSql(input: { receiptItemId: SQL; inventoryId: SQL; receivedQuantity: SQL }): SQL {
  return sql`CASE WHEN EXISTS (
    SELECT 1 FROM inventory_lots sl WHERE sl.receiptItemId=${input.receiptItemId}
      AND sl.specificationStatus IN ('pending','rejected') AND sl.remainingQuantity>0
  ) THEN ${input.receivedQuantity} ELSE LEAST(${input.receivedQuantity},COALESCE((
    SELECT SUM(CASE WHEN sl.conversionFactor>0 THEN GREATEST(0,sl.remainingQuantity-
      ${specificationAvailableSql("sl", input.inventoryId, sql`sl.remainingQuantity`)})*1.0/sl.conversionFactor
      ELSE ${input.receivedQuantity} END)
    FROM inventory_lots sl WHERE sl.receiptItemId=${input.receiptItemId}
      AND sl.specificationStatus='partial' AND sl.remainingQuantity>0
  ),0)) END`;
}

/** Physically received construction stock awaiting inspection (or native return)
 * remains covered by its linked purchase, but is never available for issue. */
export function pendingPurchaseCoverageQuantity(
  linkedQuantity: number,
  orderStatus: string | null | undefined,
  itemStatus: string | null | undefined,
  inventoryReceivedQuantity: number | null | undefined,
  specificationHeldQuantity: number | null | undefined = 0,
): number {
  const linked = Math.max(0, Number(linkedQuantity || 0));
  const held = Math.min(linked, Math.max(0, Number(specificationHeldQuantity || 0)));
  const terminal = ["rejected", "received", "closed"].includes(String(orderStatus || ""))
    || ["rejected", "cancelled", "purchase_cancelled", "delivered_to_requester"].includes(String(itemStatus || ""));
  const unreceived = terminal ? 0 : Math.max(0, linked - Number(inventoryReceivedQuantity || 0));
  return Number(Math.min(linked, unreceived + held).toFixed(3));
}
