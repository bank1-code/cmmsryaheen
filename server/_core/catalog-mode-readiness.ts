import { sql } from "drizzle-orm";

/** Refuse optional mode before its explicitly reviewed manual migration is installed. */
export async function assertOptionalCatalogSchema(database: any): Promise<void> {
  if (!database) throw new Error("تعذر تفعيل وضع الكتالوج الاختياري: قاعدة البيانات غير متاحة");
  const [rows] = await database.execute(sql`SELECT TABLE_NAME AS tableName,COLUMN_NAME AS columnName,IS_NULLABLE AS nullable
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
    AND ((TABLE_NAME='operational_issue_items' AND COLUMN_NAME IN ('catalogItemId','inventoryId'))
      OR (TABLE_NAME='pmv2_material_usages' AND COLUMN_NAME='catalogItemId')
      OR (TABLE_NAME='inventory_count_items' AND COLUMN_NAME IN ('manualOpeningKey','manualOpeningFingerprint')))`);
  const found = new Map((rows as any[]).map(row => [`${row.tableName}.${row.columnName}`, row.nullable]));
  for (const key of ["operational_issue_items.catalogItemId", "operational_issue_items.inventoryId", "pmv2_material_usages.catalogItemId", "inventory_count_items.manualOpeningKey", "inventory_count_items.manualOpeningFingerprint"]) {
    if (found.get(key) !== "YES") throw new Error(`وضع الكتالوج الاختياري يحتاج SQL التهيئة قبل التشغيل: ${key}`);
  }
}
