import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import type {
  SeniorLinkedPurchaseItem,
  SeniorLinkedPurchaseOrder,
} from "../../../shared/senior-linked-purchase";
import { readScopeChunks } from "../../_core/authz/read-batch";
import { loadSeniorLinkedPurchaseReadScope } from "../../_core/authz/senior-linked-purchase-read";
import { readSeniorSupplierReturnPurchaseItems } from "../../supplier-return-followup/runtime";

export type SeniorLinkedPurchaseActor = {
  id: number;
  role: string;
  isActive?: number | boolean | null;
};
const deny = () =>
  new TRPCError({
    code: "FORBIDDEN",
    message: "ليس لديك صلاحية لاستعراض طلب الشراء المرتبط",
  });
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
async function rows(database: any, query: any): Promise<any[]> {
  const result = await database.execute(query);
  if (!Array.isArray(result?.[0]))
    throw Error("تعذر قراءة تفاصيل طلب الشراء المرتبط");
  return result[0];
}

/** Explicit follow-up projection only. Never install this grant in the ordinary
 * order/list/action/PDF guards; each operation rebuilds its own current sources. */
export async function seniorLinkedPurchaseItemIds(
  database: any,
  actor: SeniorLinkedPurchaseActor,
  orderIds: number[]
) {
  if (
    actor.role !== "senior_management" ||
    !(actor.isActive === 1 || actor.isActive === true) ||
    !positive(actor.id)
  )
    throw deny();
  const ids = Array.from(new Set(orderIds)).filter(positive);
  if (ids.length !== new Set(orderIds).size) throw deny();
  const scope = await loadSeniorLinkedPurchaseReadScope(database, actor, ids, {
    pricingBundlesEnabled:
      process.env.DELEGATE_PRICING_BUNDLES_ENABLED === "true",
  });
  const replacements = await readSeniorSupplierReturnPurchaseItems(
    actor,
    ids,
    database
  );
  for (const row of replacements) {
    const orderId = Number(row.purchaseOrderId),
      itemId = Number(row.itemId);
    if (!ids.includes(orderId) || !positive(itemId)) continue;
    const members = scope.get(orderId) || new Set<number>();
    members.add(itemId);
    scope.set(orderId, members);
  }
  return scope;
}

/** No source secret, header totals, signatures, hidden siblings, PDF permissions
 * or commands are returned. Source identity is established before reading facts. */
export async function readSeniorLinkedPurchaseOrder(
  database: any,
  actor: SeniorLinkedPurchaseActor,
  orderId: number,
  language = "ar"
): Promise<SeniorLinkedPurchaseOrder> {
  if (!positive(orderId)) throw deny();
  const scope = await seniorLinkedPurchaseItemIds(database, actor, [orderId]);
  const permitted = Array.from(scope.get(orderId) || []);
  if (!permitted.length) throw deny();
  const [order] = await rows(
    database,
    sql`SELECT p.id,p.poNumber,p.status,p.createdAt,p.submittedAt,u.name AS requestedByName
    FROM purchase_orders p LEFT JOIN users u ON u.id=p.requestedById WHERE p.id=${orderId}`
  );
  if (!order) throw deny();
  const name = (table: string) => {
    // These identifiers are fixed server constants, never client-controlled SQL.
    const field = sql.raw(table);
    return language === "en"
      ? sql`COALESCE(NULLIF(${field}.nameEn,''),${field}.name)`
      : language === "ur"
        ? sql`COALESCE(NULLIF(${field}.nameUr,''),${field}.name)`
        : sql`${field}.name`;
  };
  const items = await readScopeChunks(permitted, chunk =>
    rows(
      database,
      sql`SELECT
    i.id,i.purchaseOrderId,i.itemName,i.itemName_ar,i.itemName_en,i.itemName_ur,
    i.description,i.description_ar,i.description_en,i.description_ur,
    ${language === "en" ? sql`COALESCE(NULLIF(i.notes_en,''),i.notes)` : language === "ur" ? sql`COALESCE(NULLIF(i.notes_ur,''),i.notes)` : sql`COALESCE(NULLIF(i.notes_ar,''),i.notes)`} AS notes,
    i.quantity,i.unit,i.status,i.requiredDate,i.estimatedUnitCost,i.estimatedTotalCost,i.actualUnitCost,i.actualTotalCost,
    i.supplierName,i.supplierInvoiceNumber,i.photoUrl,i.invoicePhotoUrl,i.purchasedPhotoUrl,i.warehousePhotoUrl,
    delegate.name AS delegateName,${name("site")} AS siteName,${name("section")} AS sectionName,asset.name AS assetName
    FROM purchase_order_items i INNER JOIN purchase_orders p ON p.id=i.purchaseOrderId
    LEFT JOIN users delegate ON delegate.id=i.delegateId
    LEFT JOIN sites site ON site.id=COALESCE(i.siteId,p.siteId)
    LEFT JOIN sections section ON section.id=COALESCE(i.sectionId,p.sectionId) AND section.siteId=site.id
    LEFT JOIN assets asset ON asset.id=COALESCE(i.assetId,p.assetId)
    WHERE i.purchaseOrderId=${orderId} AND i.id IN (${sql.join(
      chunk.map(id => sql`${id}`),
      sql`,`
    )}) ORDER BY i.id`
    )
  );
  if (
    !items.length ||
    items.some(
      item =>
        Number(item.purchaseOrderId) !== orderId ||
        !scope.get(orderId)?.has(Number(item.id))
    )
  )
    throw deny();
  const text = (value: unknown) => (value == null ? null : String(value));
  const fields = [
    "itemName_ar",
    "itemName_en",
    "itemName_ur",
    "description",
    "description_ar",
    "description_en",
    "description_ur",
    "notes",
    "unit",
    "requiredDate",
    "estimatedUnitCost",
    "estimatedTotalCost",
    "actualUnitCost",
    "actualTotalCost",
    "supplierName",
    "supplierInvoiceNumber",
    "delegateName",
    "siteName",
    "sectionName",
    "assetName",
    "photoUrl",
    "invoicePhotoUrl",
    "purchasedPhotoUrl",
    "warehousePhotoUrl",
  ] as const;
  const projection = items.map(item => ({
    id: Number(item.id),
    purchaseOrderId: orderId,
    itemName: String(item.itemName),
    quantity: Number(item.quantity),
    status: String(item.status),
    ...Object.fromEntries(fields.map(field => [field, text(item[field])])),
  })) as SeniorLinkedPurchaseItem[];
  return {
    id: Number(order.id),
    poNumber: String(order.poNumber),
    status: String(order.status),
    createdAt: String(order.createdAt),
    submittedAt: text(order.submittedAt),
    requestedByName: text(order.requestedByName),
    readOnly: true,
    items: projection,
  };
}

/** Only the exact saved image of an independently authorized source line. */
export async function canReadSeniorLinkedPurchasePhoto(
  database: any,
  actor: SeniorLinkedPurchaseActor,
  itemId: number,
  orderId: number,
  key: string,
  keyFromValue: (value: unknown) => string | null
): Promise<boolean> {
  if (!positive(itemId) || !positive(orderId) || !key) return false;
  const scope = await seniorLinkedPurchaseItemIds(database, actor, [orderId]);
  if (!scope.get(orderId)?.has(itemId)) return false;
  const [item] = await rows(
    database,
    sql`SELECT id,purchaseOrderId,photoUrl,invoicePhotoUrl,purchasedPhotoUrl,warehousePhotoUrl
    FROM purchase_order_items WHERE id=${itemId} AND purchaseOrderId=${orderId}`
  );
  return (
    !!item &&
    Number(item.purchaseOrderId) === orderId &&
    [
      item.photoUrl,
      item.invoicePhotoUrl,
      item.purchasedPhotoUrl,
      item.warehousePhotoUrl,
    ].some(value => keyFromValue(value) === key)
  );
}
