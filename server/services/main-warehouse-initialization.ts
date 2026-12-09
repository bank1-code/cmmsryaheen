import { sql, type SQL } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

type Actor = { id: number; role: string };
type Transaction = { execute(query: SQL): Promise<any> };
export type WarehouseInitializationPort = { transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> };

/** An explicit setup action, independent of catalog mode and stock writers. */
export async function initializeMainWarehouse(actor: Actor, port: WarehouseInitializationPort) {
  if (!["owner", "admin"].includes(actor.role)) throw new TRPCError({code:"FORBIDDEN"});
  return port.transaction(async tx => {
    // Every initializer locks the same administrator set in the same order.
    // This serializes an initially empty warehouse table without relying on gap locks.
    const [administrators] = await tx.execute(sql`SELECT id,role,isActive FROM users WHERE role IN ('owner','admin') ORDER BY id FOR UPDATE`);
    const current = administrators.find((user: any) => Number(user.id) === actor.id);
    if (!current || current.role !== actor.role || Number(current.isActive) !== 1)
      throw new TRPCError({code:"FORBIDDEN",message:"تهيئة المستودع العام للأدمن والمالك النشطين فقط"});
    const [existing] = await tx.execute(sql`SELECT id,type,isActive FROM warehouses WHERE type='main' OR code='MAIN' ORDER BY id FOR UPDATE`);
    const main = existing.filter((row: any) => row.type === "main");
    if (main.length === 1 && Number(main[0].isActive) === 1) return {id:Number(main[0].id),created:false};
    if (existing.length) throw new TRPCError({code:"CONFLICT",message:"توجد تهيئة سابقة للمستودع العام تحتاج مراجعة؛ لم يُنشأ مستودع آخر"});
    const [result] = await tx.execute(sql`INSERT INTO warehouses (code,nameAr,nameEn,type,isActive) VALUES ('MAIN','المستودع العام','Main warehouse','main',1)`);
    const id = Number(result.insertId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("تعذر حفظ المستودع العام");
    await tx.execute(sql`INSERT INTO audit_logs (userId,action,entityType,entityId,newValues) VALUES (${actor.id},'initialize_main_warehouse','warehouse',${id},${JSON.stringify({code:"MAIN",type:"main",nameAr:"المستودع العام"})})`);
    return {id,created:true};
  });
}
