import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { inventory, inventoryCountItems } from "../../../drizzle/schema";
import { getNextInventoryCode } from "../../_core/db/warehouse-receipts";
import { createInventoryItemV2 } from "../../_core/db/warehouse-returns";
import { normalizeInventoryQuantity } from "../../_core/inventory-costing";

export type ManualOpeningBalance = {
  operationId:number;warehouseId:number;itemName:string;unit:string;quantity:number;cost:number;
  createdById:number;operationKey:string;expiryDate?:string|null;
};
/** Caller owns the mutable count-operation lock and transaction. No name-based
 * merge and no quantity/value posting occur until the existing settlement writer. */
export async function stageManualOpeningBalance(tx:any,raw:ManualOpeningBalance) {
  const itemName=raw.itemName.trim(),unit=raw.unit.trim();
  const quantity=normalizeInventoryQuantity(raw.quantity),cost=Number(raw.cost);
  if(!itemName||itemName.length>300||!unit||unit.length>50)throw Error("اسم المادة ووحدة الصرف مطلوبان");
  if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(cost)||cost<0)throw Error("الكمية أو تكلفة الوحدة غير صالحة");
  if(!raw.operationKey||raw.operationKey.length>120)throw Error("معرف إضافة الرصيد الافتتاحي مطلوب");
  const creationKey=createHash("sha256").update(JSON.stringify([raw.createdById,raw.operationKey])).digest("hex");
  const fingerprint=createHash("sha256").update(JSON.stringify([itemName,unit,quantity,cost,raw.expiryDate||null])).digest("hex");
  const [oldRows]=await tx.execute(sql`SELECT inventoryId,manualOpeningFingerprint FROM inventory_count_items WHERE operationId=${raw.operationId} AND manualOpeningKey=${creationKey} FOR UPDATE`);
  let inventoryId:number,internalCode:string,countItemId:number;
  if(oldRows[0]){
    if(oldRows[0].manualOpeningFingerprint!==fingerprint)throw Error("معرف الإضافة مستخدم لبيانات مختلفة");
    inventoryId=Number(oldRows[0].inventoryId);
    const [existing]=await tx.select().from(inventory).where(eq(inventory.id,inventoryId)).limit(1);
    const [countItem]=await tx.select().from(inventoryCountItems).where(and(eq(inventoryCountItems.operationId,raw.operationId),eq(inventoryCountItems.inventoryId,inventoryId))).limit(1);
    if(!existing||!countItem)throw Error("مرجع الإضافة السابقة غير مكتمل");
    internalCode=existing.internalCode;countItemId=countItem.id;
  }else{
    internalCode=await getNextInventoryCode(tx);
    inventoryId=Number(await createInventoryItemV2({itemName,itemNameAr:itemName,quantity:0,unit,purchaseUnit:unit,issueUnit:unit,
      issueUnitApprovedAt:new Date().toISOString().slice(0,23).replace("T"," "),conversionFactor:"1.0000",internalCode,
      averageCost:cost.toFixed(4),totalCostValue:"0.00",linkedItemId:undefined,warehouseId:raw.warehouseId},tx));
    if(!inventoryId)throw Error("تعذر إنشاء سجل المخزون الافتتاحي");
    const [inserted]=await tx.insert(inventoryCountItems).values({operationId:raw.operationId,inventoryId,systemQuantity:"0.000",unitSnapshot:unit,
      countedQuantity:quantity.toFixed(3),diffQuantity:quantity.toFixed(3),countedById:raw.createdById,countedAt:new Date(),expiryDate:raw.expiryDate||null,notes:"رصيد افتتاحي يدوي — بانتظار تطبيق التسوية وإنشاء الدفعة وQR"});
    countItemId=Number(inserted.insertId);
    await tx.execute(sql`UPDATE inventory_count_items SET manualOpeningKey=${creationKey},manualOpeningFingerprint=${fingerprint} WHERE id=${countItemId}`);
  }
  return {replayed:Boolean(oldRows[0]),countItemId,inventoryId,catalogItemId:null,itemName,itemNameEn:null,unit,quantity,internalCode,openingBalancePending:true};
}
