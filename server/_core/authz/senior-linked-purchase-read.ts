import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { readScopeChunks, groupReadRows } from "./read-batch";

export type SeniorLinkedPurchaseActor = { id: number; role: string; isActive?: number | boolean | null };
export interface SeniorLinkedPurchaseDatabase { execute(query: SQL): Promise<any> }
export type SeniorLinkedPurchaseReadOptions = { pricingBundlesEnabled?: boolean };

const positiveId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const idsSql = (ids: number[]) => sql.join(ids.map(id => sql`${id}`), sql`, `);
const forbidden = () => new TRPCError({ code: "FORBIDDEN", message: "استعراض طلب الشراء المرتبط متاح للإدارة العليا النشطة فقط" });
async function rows(database: SeniorLinkedPurchaseDatabase, query: SQL): Promise<any[]> {
  const result = await database.execute(query);
  if (!Array.isArray(result?.[0])) throw new Error("تعذر قراءة نطاق طلب الشراء المرتبط");
  return result[0];
}
function add(scope: Map<number, Set<number>>, orderId: number, itemId: number) {
  const items = scope.get(orderId) ?? new Set<number>();
  items.add(itemId); scope.set(orderId, items);
}

/** Proves every frozen member, including parents outside the requested page.
 * Snapshot JSON is never a source of parent/item identity on its own. */
function verifiedSnapshotMembers(bundle: any, members: any[]): Array<{ itemId: number; orderId: number }> {
  let snapshot: any;
  try { snapshot = typeof bundle.snapshotJson === "string" ? JSON.parse(bundle.snapshotJson) : bundle.snapshotJson; }
  catch { return []; }
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.rows) || !snapshot.rows.length ||
    snapshot.rows.length > 20 || snapshot.rows.length !== members.length) return [];
  const frozen = new Map<number, number>();
  for (const row of snapshot.rows) {
    if (!row || !positiveId(row.id) || !positiveId(row.purchaseOrderId) || frozen.has(row.id)) return [];
    frozen.set(row.id, row.purchaseOrderId);
  }
  const seen = new Set<number>(), verified: Array<{ itemId: number; orderId: number }> = [];
  for (const member of members) {
    const itemId = Number(member.itemId), orderId = Number(member.purchaseOrderId);
    if (!positiveId(itemId) || !positiveId(orderId) || seen.has(itemId) ||
      Number(member.memberItemId) !== itemId || Number(member.existingPurchaseOrderId) !== orderId ||
      frozen.get(itemId) !== orderId) return [];
    seen.add(itemId); verified.push({ itemId, orderId });
  }
  return verified;
}

async function pricingBundleScope(database: SeniorLinkedPurchaseDatabase, orderIds: number[]) {
  const tables = await rows(database, sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('delegate_pricing_bundles','delegate_pricing_bundle_items')`);
  const present = new Set(tables.map(row => String(row.name).toLowerCase()));
  if (!present.has("delegate_pricing_bundles") || !present.has("delegate_pricing_bundle_items")) return [];
  const candidates = await readScopeChunks(orderIds, chunk => rows(database, sql`SELECT DISTINCT b.id AS bundleId
    FROM delegate_pricing_bundles b JOIN delegate_pricing_bundle_items m ON m.bundleId=b.id AND m.removedAt IS NULL
    JOIN purchase_order_items i ON i.id=m.purchaseOrderItemId JOIN purchase_orders p ON p.id=i.purchaseOrderId
    WHERE b.status IN ('sent','archived') AND p.id IN (${idsSql(chunk)})`));
  const bundleIds = Array.from(new Set(candidates.map(row => Number(row.bundleId)))).filter(positiveId);
  const bundles = await readScopeChunks(bundleIds, chunk => rows(database, sql`SELECT id,snapshotJson FROM delegate_pricing_bundles
    WHERE id IN (${idsSql(chunk)}) AND status IN ('sent','archived')`));
  const members = await readScopeChunks(bundleIds, chunk => rows(database, sql`SELECT m.bundleId,m.purchaseOrderItemId AS memberItemId,
    i.id AS itemId,i.purchaseOrderId,p.id AS existingPurchaseOrderId
    FROM delegate_pricing_bundle_items m LEFT JOIN purchase_order_items i ON i.id=m.purchaseOrderItemId
    LEFT JOIN purchase_orders p ON p.id=i.purchaseOrderId
    WHERE m.bundleId IN (${idsSql(chunk)}) AND m.removedAt IS NULL`));
  const byBundle = groupReadRows(members, member => Number(member.bundleId));
  return bundles.flatMap(bundle => verifiedSnapshotMembers(bundle, byBundle.get(Number(bundle.id)) ?? []));
}

/** Explicit linked-document read only. Does not alter global PO visibility,
 * actions, approval authority, document permissions, or any persisted state.
 * Callers may compose another verified source only after this fresh actor check. */
export async function loadSeniorLinkedPurchaseReadScope(database: SeniorLinkedPurchaseDatabase, actor: SeniorLinkedPurchaseActor,
  orderIds: readonly number[], options: SeniorLinkedPurchaseReadOptions = {}): Promise<Map<number, Set<number>>> {
  if (!actor || !positiveId(actor.id) || actor.role !== "senior_management" || actor.isActive !== 1) throw forbidden();
  if (!Array.isArray(orderIds) || orderIds.some(id => !positiveId(id))) throw new TRPCError({ code: "BAD_REQUEST", message: "معرف طلب الشراء غير صالح" });
  const [current] = await rows(database, sql`SELECT id,role,isActive FROM users WHERE id=${actor.id}`);
  if (!current || Number(current.id) !== actor.id || current.role !== actor.role || Number(current.isActive) !== 1) throw forbidden();
  const requested = Array.from(new Set(orderIds)), scope = new Map<number, Set<number>>();
  if (!requested.length) return scope;
  // Keep this predicate identical to getPurchaseSupplyTrackingItems.
  const supply = await readScopeChunks(requested, chunk => rows(database, sql`SELECT i.id AS itemId,p.id AS purchaseOrderId
    FROM purchase_order_items i JOIN purchase_orders p ON p.id=i.purchaseOrderId
    WHERE p.id IN (${idsSql(chunk)}) AND p.status<>'draft' AND i.delegateId IS NOT NULL
      AND i.status NOT IN ('delivered_to_warehouse','delivered_to_requester','rejected','cancelled','needs_item_revision','purchase_cancelled')`));
  for (const row of supply) {
    const orderId = Number(row.purchaseOrderId), itemId = Number(row.itemId);
    if (positiveId(orderId) && positiveId(itemId)) add(scope, orderId, itemId);
  }
  if (options.pricingBundlesEnabled === true) {
    const allowedOrders = new Set(requested);
    for (const member of await pricingBundleScope(database, requested)) {
      if (allowedOrders.has(member.orderId)) add(scope, member.orderId, member.itemId);
    }
  }
  return scope;
}
