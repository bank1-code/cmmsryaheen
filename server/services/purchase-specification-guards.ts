import { sql, type SQL } from "drizzle-orm";
import { readScopeChunks } from "../_core/authz/read-batch";
import { loadEmergencyItemStates } from "./emergency-purchases/service";

export type SpecificationMovementKind = "issue" | "transfer" | "supplier_return" | "disposal";

function validId(value: unknown): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("معرف دفعة مطابقة المواصفات غير صالح");
  return id;
}

async function readRows(tx: any, query: any): Promise<any[]> {
  const result = await tx.execute(query);
  if (!Array.isArray(result?.[0])) throw new Error("تعذر التحقق من مطابقة مواصفات الدفعة");
  return result[0];
}

function permitted(status: unknown, kind: SpecificationMovementKind): boolean {
  if (status === "partial") return true;
  if (status === null || status === "approved") return true;
  return status === "rejected" && kind === "supplier_return";
}

export type SpecificationQuantityInput = {
  specificationStatus?: unknown; balanceQuantity: unknown; remainingQuantity: unknown;
  specificationRejectedRemainingQuantity?: unknown; inventoryId?: number | null; receiptInventoryId?: number | null;
};

/** Physical quantities stay unchanged; only the original receipt inventory carries the reserve. */
export function specificationAvailableQuantity(input: SpecificationQuantityInput, kind: SpecificationMovementKind = "issue"): number {
  const balance = Number(input.balanceQuantity), remaining = Number(input.remainingQuantity);
  if (![balance, remaining].every(Number.isFinite) || balance < 0 || remaining < 0 || !permitted(input.specificationStatus, kind)) return 0;
  const physical = Math.min(balance, remaining);
  if (input.specificationStatus !== "partial") return physical;
  const held = Number(input.specificationRejectedRemainingQuantity);
  if (!Number.isFinite(held) || held < 0 || held > remaining || !input.inventoryId || !input.receiptInventoryId) return 0;
  const origin = Number(input.inventoryId) === Number(input.receiptInventoryId);
  if (kind === "supplier_return") return held === 0 ? physical : origin ? Math.min(physical, held) : 0;
  return Math.max(0, Math.min(balance - (origin ? held : 0), remaining - held));
}

/** SQL counterpart for batched availability readers. Never use a receipt's full quantity as its held share. */
export function specificationAvailableSql(lotAlias: string, inventoryId: SQL, balance: SQL, kind: SpecificationMovementKind = "issue"): SQL {
  const col = (field: string) => sql`${sql.identifier(lotAlias)}.${sql.identifier(field)}`;
  const status = col("specificationStatus"), remaining = col("remainingQuantity"), held = col("specificationRejectedRemainingQuantity");
  const origin = sql`(SELECT sri.inventoryId FROM warehouse_receipt_items sri WHERE sri.id=${col("receiptItemId")} AND sri.receiptId=${col("receiptId")} AND sri.purchaseOrderItemId=${col("purchaseOrderItemId")} LIMIT 1)`;
  const partial = kind === "supplier_return"
    ? sql`CASE WHEN ${held}=0 THEN LEAST(${balance},${remaining}) WHEN ${inventoryId}=${origin} THEN LEAST(${balance},${remaining},${held}) ELSE 0 END`
    : sql`GREATEST(0,LEAST(${balance}-CASE WHEN ${inventoryId}=${origin} THEN ${held} ELSE 0 END,${remaining}-${held}))`;
  return sql`CASE WHEN ${status}='partial' THEN CASE WHEN ${origin} IS NOT NULL AND ${held}>=0 AND ${held}<=${remaining} THEN ${partial} ELSE 0 END
    WHEN ${status} IS NULL OR ${status}='approved' ${kind === "supplier_return" ? sql`OR ${status}='rejected'` : sql``}
    THEN GREATEST(0,LEAST(${balance},${remaining})) ELSE 0 END`;
}

async function partialMovementState(tx: any, lot: any, inventoryId: number) {
  const [source] = await readRows(tx, sql`SELECT ri.inventoryId AS receiptInventoryId,b.quantity AS balanceQuantity
    FROM inventory_lots l JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId AND ri.receiptId=l.receiptId AND ri.purchaseOrderItemId=l.purchaseOrderItemId
    JOIN inventory_lot_balances b ON b.lotId=l.id AND b.inventoryId=${inventoryId} WHERE l.id=${Number(lot.id)} FOR UPDATE`);
  return { ...lot, ...source, inventoryId };
}

const emergencyHoldMessage = "الدفعة مرتبطة بشراء طارئ بانتظار اعتماد الحسابات والإدارة العليا";

export async function loadEmergencyHolds(tx: any, sourceItemIds: number[]) {
  const states = await loadEmergencyItemStates(tx, sourceItemIds.filter(id => Number.isSafeInteger(id) && id > 0));
  return new Set(Array.from(states.entries()).filter(([, state]) => !state.approved).map(([id]) => id));
}

/** Fresh, locked check at the physical writer; callers cannot authorize from a list snapshot. */
export async function assertSpecificationLotMovement(
  tx: any,
  input: { lotId: number; kind: SpecificationMovementKind; inventoryId?: number; quantity?: number; specificationId?: number },
): Promise<number | undefined> {
  const lotId = validId(input.lotId);
  const [lot] = await readRows(tx, sql`SELECT id,specificationStatus,purchaseOrderItemId,remainingQuantity,specificationRejectedRemainingQuantity FROM inventory_lots WHERE id=${lotId} FOR UPDATE`);
  if (!lot) throw new Error("دفعة مطابقة المواصفات غير موجودة");
  // A stale rejected-source form must never become an ordinary return of approved stock.
  if (input.specificationId != null && (input.kind !== "supplier_return" || validId(input.specificationId) !== lotId
    || !(lot.specificationStatus === "rejected" || (lot.specificationStatus === "partial" && Number(lot.specificationRejectedRemainingQuantity) > 0)))) {
    throw new Error("الكمية المرفوضة لم تعد متاحة لهذا المرتجع؛ حدّث مرفوضات المواصفات");
  }
  if (permitted(lot.specificationStatus, input.kind)) {
    if ((await loadEmergencyHolds(tx, [Number(lot.purchaseOrderItemId)])).size) throw new Error(emergencyHoldMessage);
    if (lot.specificationStatus === "partial") {
      if (!input.inventoryId || !Number.isFinite(input.quantity) || !(input.quantity! > 0)) throw new Error("يلزم تحديد سجل المخزون والكمية للتحقق من حجز المطابقة الجزئية");
      const available = specificationAvailableQuantity(await partialMovementState(tx, lot, input.inventoryId), input.kind);
      if (input.quantity! > available) throw new Error("الكمية تتجاوز الجزء المتاح من دفعة المطابقة الجزئية؛ الكمية المرفوضة محجوزة لمرتجع المورد");
      return available;
    }
    return;
  }
  if (lot.specificationStatus === "pending") throw new Error("الدفعة بانتظار مطابقة المواصفات من مدير الإنشاءات؛ لا يمكن التصرف بها قبل القرار");
  if (lot.specificationStatus === "rejected") throw new Error("الدفعة مرفوضة في مطابقة المواصفات؛ يمكن إرجاعها للمورد فقط");
  throw new Error("حالة مطابقة مواصفات الدفعة غير صالحة؛ لا يمكن تنفيذ الحركة");
}

/** Read-only selection filter. Scope belongs to this call and grows by distinct 500-ID chunks. */
export async function filterSpecificationLots<T>(
  tx: any,
  lots: T[],
  getId: (row: T) => number = row => Number((row as any).lotId ?? (row as any).id),
  kind: SpecificationMovementKind = "issue",
): Promise<T[]> {
  const ids = lots.map(row => validId(getId(row)));
  const statuses = await readScopeChunks(ids, chunk => readRows(tx,
    sql`SELECT id,specificationStatus,purchaseOrderItemId FROM inventory_lots WHERE id IN (${sql.join(chunk.map(id => sql`${id}`), sql`,`)})`));
  const specificationEligible = statuses.filter(row => permitted(row.specificationStatus, kind));
  const holds = await loadEmergencyHolds(tx, specificationEligible.map(row => Number(row.purchaseOrderItemId)));
  const allowed = new Set(specificationEligible.filter(row => !holds.has(Number(row.purchaseOrderItemId))).map(row => Number(row.id)));
  const partialIds = specificationEligible.filter(row => row.specificationStatus === "partial").map(row => Number(row.id));
  const partialRows = await readScopeChunks(partialIds, chunk => readRows(tx,
    sql`SELECT l.id,b.inventoryId,l.specificationStatus,l.remainingQuantity,l.specificationRejectedRemainingQuantity,b.quantity AS balanceQuantity,
      ri.inventoryId AS receiptInventoryId FROM inventory_lots l JOIN inventory_lot_balances b ON b.lotId=l.id
      LEFT JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId AND ri.receiptId=l.receiptId AND ri.purchaseOrderItemId=l.purchaseOrderItemId
      WHERE l.id IN (${sql.join(chunk.map(id => sql`${id}`), sql`,`)})`));
  const byInventory = new Map(partialRows.map(row => [`${Number(row.id)}:${Number(row.inventoryId)}`, row]));
  const partial = new Set(partialIds);
  return lots.flatMap((row, index) => {
    if (!allowed.has(ids[index])) return [];
    if (!partial.has(ids[index])) return [row];
    const available = specificationAvailableQuantity(byInventory.get(`${ids[index]}:${Number((row as any).inventoryId)}`) ?? {
      specificationStatus: "partial", balanceQuantity: 0, remainingQuantity: 0,
    }, kind);
    if (!(available > 0)) return [];
    return [{ ...row, availableQuantity: available,
      ...((row as any).quantity != null ? { quantity: Math.min(Number((row as any).quantity), available) } : {}),
      ...((row as any).balanceQuantity != null ? { balanceQuantity: Math.min(Number((row as any).balanceQuantity), available) } : {}),
    }];
  });
}

/** Disabling Lots cannot expose a held physical receipt through an aggregate-only writer. */
export async function assertNoSpecificationAggregateBypass(tx: any, inventoryId: number): Promise<void> {
  const id = validId(inventoryId);
  const lots = await readRows(tx, sql`SELECT l.id,l.specificationStatus,l.purchaseOrderItemId FROM inventory_lots l
    JOIN inventory_lot_balances b ON b.lotId=l.id
    WHERE b.inventoryId=${id} AND b.quantity>0
      AND (l.purchaseOrderItemId IS NOT NULL OR l.specificationStatus IN ('pending','rejected','partial'))
    ORDER BY l.id FOR UPDATE`);
  if (lots.some(lot => ["pending", "rejected", "partial"].includes(lot.specificationStatus))) {
    throw new Error("يوجد رصيد خاضع لمطابقة المواصفات؛ يجب تفعيل تتبع اللوتات واختيار دفعة مسموحة قبل التصرف بالمخزون");
  }
  if ((await loadEmergencyHolds(tx, lots.map(lot => Number(lot.purchaseOrderItemId)))).size) throw new Error(emergencyHoldMessage);
}

/** An old compatible lot cannot mark a different, held purchase line delivered. */
export async function assertSpecificationPurchaseItemCompletion(tx: any, purchaseOrderItemId: number, source?: { lotId: number; inventoryId: number }): Promise<boolean> {
  const id = validId(purchaseOrderItemId);
  if ((await loadEmergencyHolds(tx, [id])).size) throw new Error(emergencyHoldMessage);
  const rows = await readRows(tx, sql`SELECT l.id,l.specificationStatus FROM inventory_lots l
    JOIN inventory_lot_balances b ON b.lotId=l.id
    WHERE l.purchaseOrderItemId=${id} AND b.quantity>0 AND (l.specificationStatus IN ('pending','rejected') OR (l.specificationStatus='partial' AND l.specificationRejectedRemainingQuantity>0))
    FOR UPDATE`);
  if (!rows.length) return true;
  // A sibling receipt may still be held. The selected lot alone may authorize
  // its accepted share, while false keeps the entire purchase line incomplete.
  if (source) {
    const [lot] = await readRows(tx, sql`SELECT id,specificationStatus,purchaseOrderItemId,remainingQuantity,specificationRejectedRemainingQuantity
      FROM inventory_lots WHERE id=${validId(source.lotId)} AND purchaseOrderItemId=${id} AND specificationStatus='partial' FOR UPDATE`);
    if (lot && specificationAvailableQuantity(await partialMovementState(tx, lot, validId(source.inventoryId))) > 0) return false;
  }
  throw new Error("لا يمكن إكمال تسليم صنف طلب الشراء قبل مطابقة المواصفات؛ عالج قرار الإنشاءات أو المرتجع أولًا");
}
