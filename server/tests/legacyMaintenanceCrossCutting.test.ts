import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { registerRetiredLegacyMaintenanceExports } from "../_core/legacy-maintenance-retirement";
import { isRetiredLegacyMaintenancePage, isRetiredLegacyMaintenanceRpc } from "../../shared/legacy-maintenance-retirement";
import { businessRpcAllowed, BUSINESS_GUARDED_ROLES } from "../../shared/business-role-policy";
import { OBSERVER_NATIVE_READ_PATHS } from "../../shared/observer-native-reads";
import { resolveMediaReferenceSources } from "../_core/authz/media-reference-sources";
import * as schema from "../../drizzle/schema";

// Execute the registered production handler; no DB, storage or network modules.
describe("Retired HTTP exports cannot become a successful SPA download", () => {
  it.each(["GET", "HEAD", "POST"])("returns an actual 410 JSON handler response for %s", method => {
    const all = vi.fn(); registerRetiredLegacyMaintenanceExports({ all } as any);
    expect(all).toHaveBeenCalledOnce();
    const [paths, handler] = all.mock.calls[0];
    expect(paths).toEqual(["/api/export/preventive-plans", "/api/export/pm-work-orders", "/api/export/pm-work-order/:id"]);
    for (const path of paths) {
      const json = vi.fn(); const status = vi.fn(() => ({ json })); const next = vi.fn();
      handler({ method, path }, { status }, next);
      expect(status).toHaveBeenCalledWith(410);
      expect(json).toHaveBeenCalledWith({ error: expect.stringContaining("PMV2") });
      expect(next).not.toHaveBeenCalled();
    }
  });
  it("registers the tombstones before either production SPA or development fallback", () => {
    const source = readFileSync("server/_core/index.ts", "utf8");
    const registered = source.indexOf("registerRetiredLegacyMaintenanceExports(app)");
    expect(registered).toBeGreaterThan(0);
    expect(registered).toBeLessThan(source.indexOf("serveStatic(app)"));
    expect(registered).toBeLessThan(source.indexOf("await setupVite(app"));
    expect(source).not.toMatch(/generatePMWorkOrderPDF|exportPreventivePlansToExcel|exportPMWorkOrdersToExcel/);
  });
});
describe("Cross-cutting retirement is exact and preserves PMV2", () => {
  it.each(["preventive.listPlans", "pmPlans.listMainPlans", "llm.predictAtRiskAssets", "dashboard.pmMonthlySummary", "reports.technicianMonthlyReport", "maintenanceReports.technicianMonthlyReport"])("denies removed RPC %s to every business role", path => {
    expect(isRetiredLegacyMaintenanceRpc(path)).toBe(true);
    for (const role of ["owner", "admin", ...BUSINESS_GUARDED_ROLES]) expect(businessRpcAllowed({ id: 1, role, isActive: 1 }, "query", path)).toBe(false);
    expect((OBSERVER_NATIVE_READ_PATHS as readonly string[]).includes(path)).toBe(false);
  });
  it.each(["/preventive", "/preventive/1?tab=x", "/preventive-maintenance", "/predictive", "/reports/preventive"])("identifies retired page %s", path => expect(isRetiredLegacyMaintenancePage(path)).toBe(true));
  it("does not identify current scheduled maintenance, reports or assets as retired", () => {
    for (const path of ["/scheduled-maintenance", "/scheduled-maintenance/my-tasks", "/assets", "/asset-metrics", "/reports/technicians"]) expect(isRetiredLegacyMaintenancePage(path)).toBe(false);
    for (const path of ["pmv2.listPlans", "pmv2.dailyReports", "assets.getMetrics", "reports.technicianPerformance", "pmv2TeamExecution.details"]) expect(isRetiredLegacyMaintenanceRpc(path)).toBe(false);
  });
  it("resolves the current media registry without any retired PM table", () => {
    const sources = resolveMediaReferenceSources(schema);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.some(source => source.kind === "pm")).toBe(false);
    expect(sources.some(source => source.tableName === "inventory_transactions")).toBe(true);
  });
});
