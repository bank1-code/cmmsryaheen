import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createHash } from "node:crypto";
import type { OperationalActor, OperationalLine } from "../../../shared/operational-issues";
import type { PreparedCreate } from "../../../shared/operational-dispatch";
import { allocateOperationalFifo } from "../../../shared/operational-dispatch";
import type { OperationalPorts } from "./service";
import { executionRows as rows } from "./issue-reference";
import { loadOperationalStock } from "./stock-procurement";

const fail = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };
const ids = (values: number[]) => sql.join(Array.from(new Set(values)).sort((a,b) => a-b).map(id => sql`${id}`), sql`,`);

/** This rollout never substitutes an inventory ID for a Catalog ID. */
export async function inventoryOperationalReady(db: any): Promise<boolean> {
  const columns = await rows(db, sql`SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='operational_issue_items' AND COLUMN_NAME IN ('inventoryId','catalogItemId')`);
  return columns.some(c => c.COLUMN_NAME === "inventoryId") && columns.some(c => c.COLUMN_NAME === "catalogItemId" && c.IS_NULLABLE === "YES");
}

/** Exact stock selection must not consume material procured for another work item.
 * The canonical writer still rechecks its own current scope and lot hold guards. */
export async function assertInventoryOperationalUnreserved(db: any, inventoryIds: number[]) {
  if (!inventoryIds.length) return;
  const reserved = await rows(db, sql`SELECT DISTINCT b.inventoryId FROM inventory_lot_balances b
    INNER JOIN inventory_lots l ON l.id=b.lotId
    LEFT JOIN purchase_order_items j ON j.id=l.purchaseOrderItemId
    LEFT JOIN purchase_orders p ON p.id=j.purchaseOrderId
    WHERE b.inventoryId IN (${ids(inventoryIds)}) AND b.quantity>0 AND (
      p.ticketId IS NOT NULL OR p.ticketItemId IS NOT NULL OR p.sourceSystem='PSCM'
      OR EXISTS (SELECT 1 FROM ticket_team_supply_links s WHERE s.sourceKind='purchase' AND s.sourceId=j.id)
      OR EXISTS (SELECT 1 FROM pmv2_material_purchase_links k WHERE k.purchaseOrderItemId=j.id)
      OR EXISTS (SELECT 1 FROM supplier_return_replacement_links r WHERE r.lotId=l.id))`);
  if (reserved.length) fail("رصيد المادة مرتبط ببلاغ أو مهمة؛ استخدم مسار صرف المرجع الأصلي");
}

export async function inventoryOperationalChoices(ports: OperationalPorts, input: { warehouseId:number; search:string; afterId:number }) {
  const db = await ports.database();
  if (!await inventoryOperationalReady(db)) fail("يلزم تجهيز وضع المواد دون كتالوج قبل استخدام الصرف التشغيلي");
  const term = `%${input.search.trim().replace(/[!%_]/g, c => "!"+c)}%`;
  const found = await rows(db, sql`SELECT i.id,i.internalCode AS code,i.itemName AS nameAr,i.itemName_en AS nameEn,
    COALESCE(NULLIF(i.issueUnit,''),i.unit) AS unit FROM inventory i
    INNER JOIN warehouses w ON (w.id=i.warehouseId OR (i.warehouseId IS NULL AND w.id=(SELECT MIN(m.id) FROM warehouses m WHERE m.type='main' AND m.isActive=1)))
    WHERE w.id=${input.warehouseId} AND w.isActive=1 AND i.isFrozen=0 AND i.quantity>0 AND i.id>${input.afterId}
    AND (i.itemName LIKE ${term} ESCAPE '!' OR i.internalCode LIKE ${term} ESCAPE '!') ORDER BY i.id LIMIT 51`);
  const selected = found.slice(0,50);
  const stock = await loadOperationalStock(db,selected.map(i => ({ id:Number(i.id), inventoryId:Number(i.id), catalogItemId:null,unit:String(i.unit || "") }) as OperationalLine),false,input.warehouseId);
  return { items:selected.map(i => ({...i,id:Number(i.id),stock:stock.find(s => s.itemId===Number(i.id))!})),next:found.length>50 ? Number(selected[49].id) : null };
}

export async function inventoryOperationalSelection(ports:OperationalPorts,warehouseId:number,inventoryIds:number[]) {
  const db=await ports.database();
  if (!await inventoryOperationalReady(db)) fail("يلزم تجهيز وضع المواد دون كتالوج قبل استخدام الصرف التشغيلي");
  const found=await rows(db,sql`SELECT i.id,COALESCE(NULLIF(i.issueUnit,''),i.unit) AS unit FROM inventory i WHERE i.id IN (${ids(inventoryIds)})`);
  if (found.length!==new Set(inventoryIds).size) fail("المادة غير موجودة؛ حدّث الاختيار");
  await assertInventoryOperationalUnreserved(db,inventoryIds);
  const stock=await loadOperationalStock(db,found.map(i => ({id:Number(i.id),inventoryId:Number(i.id),catalogItemId:null,unit:String(i.unit || "")}) as OperationalLine),false,warehouseId);
  return stock.map(s => ({...s,linkedWork:[]}));
}

/** Header, exact inventory identity, immutable unit/context snapshots and audit
 * are written in one transaction. Quantity/cost writers remain canonical. */
export async function createInventoryOperational(ports:OperationalPorts,actor:OperationalActor,input:PreparedCreate) {
  if (input.items.some(i => !i.inventoryId || i.catalogItemId || i.source!=="inventory")) fail("اختر مادة فعلية من المخزون دون مرجع كتالوج");
  const inventoryIds=input.items.map(i => i.inventoryId!);
  if (new Set(inventoryIds).size!==inventoryIds.length) fail("لا يمكن تكرار سجل المخزون في الطلب");
  const db=await ports.database();
  if (!await inventoryOperationalReady(db)) fail("يلزم تجهيز وضع المواد دون كتالوج قبل استخدام الصرف التشغيلي");
  return db.transaction(async (tx:any) => {
    const [current]=await rows(tx,sql`SELECT id,role,isActive FROM users WHERE id=${actor.id} FOR UPDATE`);
    if (!current || Number(current.isActive)!==1 || current.role!==actor.role) throw new TRPCError({code:"FORBIDDEN"});
    const fingerprint=createHash("sha256").update(JSON.stringify({...input,operationKey:undefined})).digest("hex");
    const [old]=await rows(tx,sql`SELECT id,orderNumber,requestFingerprint FROM operational_issue_orders WHERE operationKey=${input.operationKey} AND createdById=${actor.id}`);
    if (old) { if(old.requestFingerprint!==fingerprint) fail("معرف الحفظ مستخدم لطلب مختلف");return {id:Number(old.id),orderNumber:String(old.orderNumber)}; }
    const [warehouse]=await rows(tx,sql`SELECT id,nameAr,nameEn FROM warehouses WHERE id=${input.warehouseId} AND isActive=1`);
    if (!warehouse) fail("المستودع غير موجود أو غير نشط");
    const sections=await rows(tx,sql`SELECT s.id,s.siteId,s.name,t.name AS siteName FROM sections s INNER JOIN sites t ON t.id=s.siteId WHERE s.id IN (${ids(input.items.map(i => i.sectionId))})`);
    const collectors=await rows(tx,sql`SELECT id,name FROM users WHERE id IN (${ids(input.items.map(i => i.collectorId))}) AND role='technician' AND isActive=1`);
    const inventories=await rows(tx,sql`SELECT id,itemName,COALESCE(NULLIF(issueUnit,''),unit) AS unit FROM inventory WHERE id IN (${ids(inventoryIds)}) ORDER BY id FOR UPDATE`);
    await assertInventoryOperationalUnreserved(tx,inventoryIds);
    const stocks=await loadOperationalStock(tx,input.items.map(i => ({id:i.inventoryId!,inventoryId:i.inventoryId!,catalogItemId:null,unit:i.unit}) as OperationalLine),true,input.warehouseId);
    const prepared=input.items.map(item => {
      const inventory=inventories.find(i => Number(i.id)===item.inventoryId);
      const stock=stocks.find(s => s.itemId===item.inventoryId)!;
      const section=sections.find(s => Number(s.id)===item.sectionId && Number(s.siteId)===item.siteId);
      const collector=collectors.find(u => Number(u.id)===item.collectorId);
      if (!inventory || !section || !collector || !String(inventory.unit || "").trim() || String(inventory.unit).trim()!==item.unit || stock.needsReview || stock.totalQuantity<=0) fail("تحقق من المادة ووحدتها ورصيدها والموقع والقسم والفني لكل بند");
      if (item.quantity<=stock.totalQuantity) allocateOperationalFifo(stock,item.quantity);
      return {...item,name:inventory.itemName,context:{version:1,warehouseId:input.warehouseId,warehouseName:warehouse.nameAr||warehouse.nameEn,siteId:item.siteId,siteName:section.siteName,sectionId:item.sectionId,sectionName:section.name,collectorId:item.collectorId,collectorName:collector.name,source:"inventory"}};
    });
    const first=prepared[0];
    const inserted=await tx.execute(sql`INSERT INTO operational_issue_orders (createdById,collectorId,siteId,sectionId,reason,operationKey,requestFingerprint,status) VALUES (${actor.id},${first.collectorId},${first.siteId},${first.sectionId},${input.reason},${input.operationKey},${fingerprint},'pending')`);
    const id=Number(inserted[0].insertId);if(!id)throw Error("تعذر حفظ الطلب");
    const orderNumber=`OPR-${new Date().getFullYear()}-${String(id).padStart(6,"0")}`;
    await tx.execute(sql`UPDATE operational_issue_orders SET orderNumber=${orderNumber} WHERE id=${id}`);
    for (const item of prepared) await tx.execute(sql`INSERT INTO operational_issue_items (orderId,catalogItemId,inventoryId,itemName,unit,quantity,dispatchContext) VALUES (${id},NULL,${item.inventoryId},${item.name},${item.unit},${item.quantity},${JSON.stringify(item.context)})`);
    await tx.execute(sql`INSERT INTO audit_logs (userId,action,entityType,entityId) VALUES (${actor.id},'operational_issue_created','operational_issue',${id})`);
    return {id,orderNumber};
  });
}
