import { sql } from "drizzle-orm";
import { readScopeChunks } from "../../_core/authz/read-batch";
import { unifiedBundleApprovalsEnabled } from "./unified-feature";

/** Only call after authorizing the order and filtering its visible batches. */
export async function readUnifiedPricingBatchReferences(database: any, purchaseOrderId: number, batchIds: number[]) {
  const result = new Map<number, {id:number;number:string;status:string}>();
  if (!batchIds.length) return result;
  if (!unifiedBundleApprovalsEnabled()) {
    const [tables] = await database.execute(sql`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='delegate_pricing_bundle_approvals'`);
    if (!Array.isArray(tables)) throw Error("تعذر التحقق من مصدر مراجعة التسعير");
    if (!tables.length) return result;
  }
  const rows = await readScopeChunks(batchIds, async ids => {
    const [rows] = await database.execute(sql`SELECT l.pricingBatchId AS batchId,b.id,b.bundleNumber,a.status
      FROM delegate_pricing_bundle_batches l INNER JOIN delegate_pricing_bundles b ON b.id=l.bundleId
      INNER JOIN delegate_pricing_bundle_approvals a ON a.bundleId=b.id
      WHERE l.purchaseOrderId=${purchaseOrderId} AND l.pricingBatchId IN (${sql.join(ids.map(id=>sql`${id}`),sql`,`)})`);
    if (!Array.isArray(rows)) throw Error("تعذر قراءة مصدر مراجعة التسعير");
    return rows;
  });
  for (const row of rows) {
    const old = result.get(Number(row.batchId));
    if (old && old.id !== Number(row.id)) throw Error("تعددت حزم المراجعة المرتبطة بنفس الدفعة");
    result.set(Number(row.batchId), {id:Number(row.id),number:String(row.bundleNumber),status:String(row.status)});
  }
  return result;
}
