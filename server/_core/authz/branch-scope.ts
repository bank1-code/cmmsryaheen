import { AsyncLocalStorage } from "node:async_hooks";
import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { readScopeChunks } from "./read-batch";

export type Branch = { id: number; siteId: number };
export type BranchScope = { actorId: number; branches: Branch[] };
const local = new AsyncLocalStorage<BranchScope>();
export const currentBranches = () => local.getStore();
export const withBranches = <T>(scope: BranchScope, fn: () => T) =>
  local.run(scope, fn);
export function outsideBranch(): never {
  throw new TRPCError({
    code: "FORBIDDEN",
    message: "هذا الإجراء أو السجل خارج نطاق فروعك. راجع مدير النظام.",
  });
}
async function rows(query: SQL) {
  const { getDb } = await import("../db/client");
  const database = await getDb();
  if (!database)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر التحقق من الفروع",
    });
  const [result] = await database.execute(query);
  return result as unknown as any[];
}
export async function loadBranches(actorId: number): Promise<BranchScope> {
  const branches =
    await rows(sql`SELECT b.id,b.siteId FROM user_branch_assignments l
    JOIN users u ON u.id=l.userId AND u.isActive=1 AND u.role='purchase_manager'
    JOIN sections b ON b.id=l.branchId AND b.isActive=1 JOIN sites s ON s.id=b.siteId AND s.isActive=1
    WHERE l.userId=${actorId} ORDER BY b.id`);
  return { actorId, branches };
}
const values = (ids: number[]) =>
  sql.join(
    ids.map(id => sql`${id}`),
    sql`,`
  );
function belongs(section: SQL, site: SQL, scope: BranchScope) {
  if (!scope.branches.length) return sql`FALSE`;
  // IDs and regions come exclusively from the active grants, never the input.
  return sql`(COALESCE(${section},0),COALESCE(${site},0)) IN (${sql.join(
    scope.branches.map(b => sql`(${b.id},${b.siteId})`),
    sql`,`
  )})`;
}
export type Resource =
  | "supplier_return_replacement_plans"
  | "delivery_documents"
  | "return_documents"
  | "warehouse_issue_batches"
  | "supplier_return_cases"
  | "tickets"
  | "assets"
  | "improvement_ideas"
  | "purchase_orders"
  | "sections"
  | "sites"
  | "notifications"
  | "ticket_items"
  | "purchase_order_items";
export function branchWhere(
  table: Resource,
  alias: string = table,
  scope = currentBranches()
): SQL | undefined {
  if (!scope) return undefined;
  if (!scope.branches.length) return sql`FALSE`;
  // All aliases are static identifiers from the calling query.
  const a = sql.identifier(alias);
  if (table === "sections")
    return belongs(sql`${a}.id`, sql`${a}.siteId`, scope);
  if (table === "sites")
    return sql`${a}.id IN (${values(Array.from(new Set(scope.branches.map(b => b.siteId))))})`;
  if (table === "supplier_return_replacement_plans")
    return sql`${a}.caseId IN (SELECT sc.id FROM supplier_return_cases sc WHERE ${branchWhere("supplier_return_cases", "sc", scope)})`;
  if (table === "supplier_return_cases")
    return sql`${a}.purchaseOrderId IN (SELECT rp.id FROM purchase_orders rp WHERE ${branchWhere("purchase_orders", "rp", scope)})`;
  if (table === "delivery_documents") {
    const issued = sql`SELECT ca.inventoryTransactionId FROM inventory_issue_cost_allocations ca
      GROUP BY ca.inventoryTransactionId HAVING MIN(CASE WHEN ${belongs(sql`ca.beneficiarySectionId`, sql`ca.beneficiarySiteId`, scope)} THEN 1 ELSE 0 END)=1`;
    return sql`((${a}.ticketId IS NOT NULL OR ${a}.poItemId>0 OR ${a}.inventoryTransactionId IN (${issued}))
      AND (${a}.ticketId IS NULL OR ${a}.ticketId IN (SELECT dt.id FROM tickets dt WHERE ${branchWhere("tickets", "dt", scope)}))
      AND (${a}.poItemId<=0 OR ${a}.poItemId IN (SELECT di.id FROM purchase_order_items di WHERE ${branchWhere("purchase_order_items", "di", scope)}))
      AND NOT EXISTS (SELECT 1 FROM inventory_issue_cost_allocations bad WHERE bad.inventoryTransactionId=${a}.inventoryTransactionId
         AND NOT (${belongs(sql`bad.beneficiarySectionId`, sql`bad.beneficiarySiteId`, scope)})))`;
  }
  if (table === "warehouse_issue_batches")
    return sql`${a}.id IN (SELECT bi.batchId FROM warehouse_issue_batch_items bi
    LEFT JOIN (SELECT d.id FROM delivery_documents d WHERE ${branchWhere("delivery_documents", "d", scope)}) AS visible ON visible.id=bi.deliveryDocumentId
    GROUP BY bi.batchId HAVING COUNT(*)=COUNT(visible.id))`;
  if (table === "return_documents")
    return sql`${a}.returnId IN (SELECT wr.id FROM warehouse_returns wr
    WHERE (wr.purchaseOrderId IS NOT NULL OR wr.sourceDeliveryDocumentId IS NOT NULL)
    AND (wr.purchaseOrderId IS NULL OR wr.purchaseOrderId IN (SELECT pr.id FROM purchase_orders pr WHERE ${branchWhere("purchase_orders", "pr", scope)}))
    AND (wr.sourceDeliveryDocumentId IS NULL OR wr.sourceDeliveryDocumentId IN (SELECT dd.id FROM delivery_documents dd WHERE ${branchWhere("delivery_documents", "dd", scope)})))`;
  if (table === "ticket_items")
    return sql`${a}.ticketId IN (SELECT bt.id FROM tickets bt WHERE ${branchWhere("tickets", "bt", scope)})`;
  if (table === "purchase_order_items")
    return sql`${a}.purchaseOrderId IN (SELECT bp.id FROM purchase_orders bp WHERE ${branchWhere("purchase_orders", "bp", scope)})`;
  if (table === "notifications")
    return sql`(${a}.userId=${scope.actorId}
    AND (${a}.relatedTicketId IS NOT NULL OR ${a}.relatedPoId IS NOT NULL)
    AND (${a}.relatedTicketId IS NULL OR ${a}.relatedTicketId IN (SELECT nt.id FROM tickets nt WHERE ${branchWhere("tickets", "nt", scope)}))
    AND (${a}.relatedPoId IS NULL OR ${a}.relatedPoId IN (SELECT np.id FROM purchase_orders np WHERE ${branchWhere("purchase_orders", "np", scope)})))`;
  if (table !== "purchase_orders")
    return belongs(sql`${a}.sectionId`, sql`${a}.siteId`, scope);
  // Legacy external jobs inherit missing context from the source ticket.
  // Validate all lines before emitting any part of a document or its total.
  const section = sql`COALESCE(h.sectionId,src.sectionId)`;
  const site = sql`COALESCE(h.siteId,src.siteId)`;
  return sql`${a}.id IN (SELECT h.id FROM purchase_orders h LEFT JOIN tickets src ON src.id=h.ticketId
    WHERE (h.ticketId IS NULL OR ${belongs(sql`src.sectionId`, sql`src.siteId`, scope)})
    AND ${belongs(section, site, scope)}
    AND NOT EXISTS (SELECT 1 FROM purchase_order_items ln WHERE ln.purchaseOrderId=h.id
      AND NOT (${belongs(sql`COALESCE(ln.sectionId,${section})`, sql`COALESCE(ln.siteId,${site})`, scope)})))`;
}
export async function requireRecords(
  table: Resource,
  ids: number[],
  scope: BranchScope,
  query = rows
) {
  if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id < 1))
    outsideBranch();
  const matches = await readScopeChunks(ids, chunk =>
    query(sql`SELECT r.id,${table === "assets" || table === "tickets" || table === "purchase_orders" ? sql`r.sectionId,r.siteId` : sql`1 AS permitted`} FROM ${sql.identifier(table)} r
    WHERE r.id IN (${values(chunk)}) AND ${branchWhere(table, "r", scope)}`)
  );
  if (new Set(matches.map(r => Number(r.id))).size !== new Set(ids).size)
    outsideBranch();
  return matches;
}
export async function allowBranchNotification(
  userId: number,
  data: { relatedTicketId?: number; relatedPoId?: number }
) {
  if (!data.relatedTicketId && !data.relatedPoId) return false;
  const scope = await loadBranches(userId);
  try {
    if (data.relatedTicketId)
      await requireRecords("tickets", [data.relatedTicketId], scope);
    if (data.relatedPoId)
      await requireRecords("purchase_orders", [data.relatedPoId], scope);
    return true;
  } catch (e) {
    if (e instanceof TRPCError && e.code === "FORBIDDEN") return false;
    throw e;
  }
}
