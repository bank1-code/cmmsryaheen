import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { ReturnFollowupError } from "./policy";
import { readRows, trialEnabled } from "./runtime";
import { replacementReceiptAllocation } from "./receipt-allocation";
import { decimal4 } from "./amounts";
import type { FollowupTx } from "./commands";

const conflict = (message: string): never => { throw new ReturnFollowupError("CONFLICT", message); };

/** Called only after the ordinary receipt line/lot has been created, inside
 * that same receipt transaction. It records provenance without writing stock.
 */
export async function linkReplacementReceipt(tx: FollowupTx, actorId: number, input: {
  purchaseOrderId: number; purchaseOrderItemId: number; receiptId: number; receiptItemId: number;
  lotId: number | null; quantityInOrderUnits: string; orderUnit: string;
}) {
  if (!await trialEnabled(tx)) return false;
  const [plan] = await readRows(tx, sql`SELECT p.id,p.caseId,p.status,p.purchaseOrderId,p.purchaseOrderItemId,p.replacementQuantity,p.replacementUnit,
      p.originalQuantityCovered,p.creditAllocationSettlementId,p.fundingSettlementId,p.additionalFunding,p.catalogItemId,
      c.inventoryId AS originalInventoryId,c.lotId AS originalLotId,c.resolution,c.returnedUnit,c.handoverStatus,c.revision AS caseRevision,c.closedAt AS caseClosedAt,
      originalLine.inventoryId AS originalReceiptInventoryId,originalStock.internalCode AS originalInternalCode,
      originalStock.linkedItemId AS originalInventoryCatalogItemId,originalLine.catalogItemId AS originalReceiptCatalogItemId,originalLot.catalogItemId AS originalLotCatalogItemId
    FROM supplier_return_replacement_plans p INNER JOIN supplier_return_cases c ON c.id=p.caseId
    LEFT JOIN warehouse_receipt_items originalLine ON originalLine.id=c.receiptItemId AND originalLine.receiptId=c.receiptId
    LEFT JOIN inventory originalStock ON originalStock.id=c.inventoryId
    LEFT JOIN inventory_lots originalLot ON originalLot.id=c.lotId
    WHERE p.purchaseOrderItemId=${input.purchaseOrderItemId} FOR UPDATE`);
  if (!plan) return false;
  if (Number(plan.purchaseOrderId) !== input.purchaseOrderId || plan.status !== "purchased" || plan.handoverStatus !== "accepted" || plan.caseClosedAt
    || String(plan.replacementUnit).trim() !== input.orderUnit.trim()) conflict("استلام البديل لا يطابق طلب التعويض المعتمد");
  const caseRevision = Number(plan.caseRevision);
  if (!Number.isSafeInteger(caseRevision) || caseRevision < 0) conflict("إصدار متابعة المرتجع غير صالح");
  if (!Number.isSafeInteger(input.lotId) || Number(input.lotId) <= 0) conflict("يلزم حفظ لوت البديل وربطه بسند الاستلام قبل إكمال المرتجع");
  // The current PO receipt workflow confirms each order item once. A smaller
  // receipt would make its remaining quantity unreachable through that flow.
  if (decimal4(input.quantityInOrderUnits) !== decimal4(String(plan.replacementQuantity))) conflict("يجب استلام كمية البديل كاملة؛ لا تدعم دورة الاستلام الحالية تجزئة بند التعويض");
  const [previous] = await readRows(tx, sql`SELECT COALESCE(SUM(receivedQuantity),0) AS received,COALESCE(SUM(compensatedOriginalQuantity),0) AS compensated
    FROM supplier_return_replacement_links WHERE caseId=${plan.caseId} AND purchaseOrderItemId=${input.purchaseOrderItemId}`);
  let allocation;
  try { allocation = replacementReceiptAllocation({ replacementQuantity: String(plan.replacementQuantity),
    originalQuantityCovered: String(plan.originalQuantityCovered), alreadyReceived: String(previous?.received ?? "0"),
    alreadyCompensated: String(previous?.compensated ?? "0"), receiving: input.quantityInOrderUnits }); }
  catch { conflict("كمية البديل تتجاوز نطاق التعويض أو سبق استلامها"); }
  if (!allocation!.completed) conflict("استلام البديل غير مكتمل");
  const [source] = await readRows(tx, sql`SELECT l.id,ri.inventoryId AS actualInventoryId,actualStock.internalCode AS actualInternalCode,
      actualStock.linkedItemId AS actualInventoryCatalogItemId,ri.catalogItemId AS actualReceiptCatalogItemId,l.catalogItemId AS actualLotCatalogItemId
    FROM inventory_lots l
    INNER JOIN warehouse_receipt_items ri ON ri.id=l.receiptItemId AND ri.receiptId=l.receiptId AND ri.purchaseOrderItemId=l.purchaseOrderItemId
    INNER JOIN warehouse_receipts r ON r.id=ri.receiptId AND r.status='confirmed'
    INNER JOIN inventory actualStock ON actualStock.id=ri.inventoryId
    WHERE l.id=${input.lotId} AND l.receiptId=${input.receiptId} AND l.receiptItemId=${input.receiptItemId}
      AND l.purchaseOrderId=${input.purchaseOrderId} AND l.purchaseOrderItemId=${input.purchaseOrderItemId} AND l.sourceType='receipt'`);
  if (!source) conflict("لوت البديل لا يطابق سند الاستلام المؤكد وصنف طلب الشراء");
  // A manually chosen DIFFERENT material cannot be received into the original
  // material's physical stock leaf. The enclosing receipt transaction rolls
  // back its stock/lot writes if this invariant fails; existing distinct B stock
  // remains selectable. Names or equal units never establish material identity.
  if (plan.catalogItemId === null && ["change_item", "refund"].includes(plan.resolution)) {
    const originalInventoryId = Number(plan.originalInventoryId);
    const receivedInventoryId = Number(source.actualInventoryId);
    if (!Number.isSafeInteger(originalInventoryId) || originalInventoryId <= 0
      || !Number.isSafeInteger(receivedInventoryId) || receivedInventoryId <= 0) conflict("تعذر التحقق من سجل مخزون الأصل والبديل");
    const sameMaterial = () => conflict("المادة البديلة مختلفة عن الأصل؛ اختر سجل مخزون مستقلًا للبديل ولا تدمجها في مخزون المادة المرتجعة");
    if (originalInventoryId === receivedInventoryId || Number(plan.originalReceiptInventoryId) === receivedInventoryId) sameMaterial();
    const originalCode = String(plan.originalInternalCode ?? "").trim();
    if (originalCode && originalCode === String(source.actualInternalCode ?? "").trim()) sameMaterial();
    const positiveId = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0;
    const originalCatalogIds = [plan.originalInventoryCatalogItemId, plan.originalReceiptCatalogItemId, plan.originalLotCatalogItemId].filter(positiveId).map(Number);
    const actualCatalogIds = [source.actualInventoryCatalogItemId, source.actualReceiptCatalogItemId, source.actualLotCatalogItemId].filter(positiveId).map(Number);
    if (actualCatalogIds.some(id => originalCatalogIds.includes(id))) sameMaterial();
    const originalLotId = Number(plan.originalLotId);
    if (!Number.isSafeInteger(originalLotId) || originalLotId <= 0) conflict("تعذر التحقق من دفعة المادة الأصلية");
    // Transfers preserve the original lot. A main/branch leaf ever holding that
    // lot is still original material even if its current quantity is zero.
    const [originalBalance] = await readRows(tx, sql`SELECT id FROM inventory_lot_balances
      WHERE lotId=${originalLotId} AND inventoryId=${receivedInventoryId} LIMIT 1 FOR UPDATE`);
    if (originalBalance) sameMaterial();
  }
  const [link] = await tx.execute(sql`INSERT INTO supplier_return_replacement_links
    (caseId,purchaseOrderId,purchaseOrderItemId,receiptId,receiptItemId,lotId,receivedQuantity,receivedUnit,compensatedOriginalQuantity,originalUnit,createdById)
    VALUES (${plan.caseId},${input.purchaseOrderId},${input.purchaseOrderItemId},${input.receiptId},${input.receiptItemId},${input.lotId},
      ${input.quantityInOrderUnits},${input.orderUnit},${allocation!.compensatedOriginalQuantity},${plan.returnedUnit},${actorId})`);
  if (!Number.isSafeInteger(Number(link?.insertId)) || Number(link.insertId) <= 0) conflict("تعذر حفظ رابط استلام البديل");
  const [credit] = await tx.execute(sql`UPDATE supplier_return_settlements SET status='completed',completedById=${actorId},completedAt=CURRENT_TIMESTAMP,revision=revision+1
    WHERE id=${plan.creditAllocationSettlementId} AND caseId=${plan.caseId} AND type='credit_allocation' AND status='management_approved'`);
  if (Number(credit?.affectedRows) !== 1) conflict("رصيد المرتجع لم يكمل اعتماده");
  if (decimal4(String(plan.additionalFunding)) > BigInt(0)) {
    const [funding] = await tx.execute(sql`UPDATE supplier_return_settlements SET status='completed',completedById=${actorId},completedAt=CURRENT_TIMESTAMP,revision=revision+1
      WHERE id=${plan.fundingSettlementId} AND caseId=${plan.caseId} AND type='additional_funding' AND status='management_approved'`);
    if (Number(funding?.affectedRows) !== 1) conflict("فرق العهدة لم يكمل اعتماده");
  }
  const [written] = await tx.execute(sql`UPDATE supplier_return_replacement_plans SET status='received',revision=revision+1
    WHERE id=${plan.id} AND status='purchased' AND purchaseOrderItemId=${input.purchaseOrderItemId}`);
  if (Number(written?.affectedRows) !== 1) conflict("تغيرت خطة التعويض أثناء الاستلام");
  const [closed] = await tx.execute(sql`UPDATE supplier_return_cases SET closedAt=CURRENT_TIMESTAMP,revision=revision+1
    WHERE id=${plan.caseId} AND revision=${caseRevision} AND closedAt IS NULL AND handoverStatus='accepted'`);
  if (Number(closed?.affectedRows) !== 1) conflict("تغيرت متابعة المرتجع أثناء إكمال التعويض");
  const operationKey = `replacement-received:${plan.id}`;
  const result = { caseId: Number(plan.caseId), planId: Number(plan.id), status: "completed", revision: caseRevision + 1,
    purchaseOrderId: input.purchaseOrderId, purchaseOrderItemId: input.purchaseOrderItemId,
    receiptId: input.receiptId, receiptItemId: input.receiptItemId, lotId: input.lotId,
    receivedQuantity: input.quantityInOrderUnits, compensatedOriginalQuantity: allocation!.compensatedOriginalQuantity };
  const requestHash = createHash("sha256").update(JSON.stringify({ actorId, ...result })).digest("hex");
  await tx.execute(sql`INSERT INTO supplier_return_events
    (caseId,actorId,action,operationKey,requestHash,fromRevision,toRevision,beforeState,afterState,result)
    VALUES (${plan.caseId},${actorId},'replacement_received',${operationKey},${requestHash},${caseRevision},${caseRevision + 1},
      ${JSON.stringify({ status: "pending", planStatus: "purchased" })},${JSON.stringify({ status: "completed", planStatus: "received" })},${JSON.stringify(result)})`);
  await tx.execute(sql`INSERT INTO audit_logs (userId,action,entityType,entityId,newValues)
    VALUES (${actorId},'supplier_return_completed','supplier_return_case',${plan.caseId},${JSON.stringify(result)})`);
  return true;
}
