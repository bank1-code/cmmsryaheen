import type { Express } from "express";

/** Explicit tombstones must precede the SPA fallback, with no DB/storage work. */
export function registerRetiredLegacyMaintenanceExports(app: Pick<Express, "all">) {
  app.all([
    "/api/export/preventive-plans",
    "/api/export/pm-work-orders",
    "/api/export/pm-work-order/:id",
  ], (_req, res) => {
    res.status(410).json({ error: "أُزيلت الصيانة الوقائية القديمة وتصديراتها. استخدم الصيانة المجدولة PMV2." });
  });
}
