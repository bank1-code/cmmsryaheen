/** Retired legacy maintenance only. PMV2 and scheduled-maintenance stay active. */
export function isRetiredLegacyMaintenancePage(rawPath: string): boolean {
  const path = rawPath.split(/[?#]/, 1)[0];
  return path === "/preventive" || path.startsWith("/preventive/") || path === "/preventive-maintenance"
    || path === "/predictive" || path.startsWith("/predictive/")
    || path === "/reports/preventive" || path.startsWith("/reports/preventive/");
}

export function isRetiredLegacyMaintenanceRpc(path: string): boolean {
  return path === "preventive" || path.startsWith("preventive.")
    || path === "pmPlans" || path.startsWith("pmPlans.")
    || path === "llm" || path.startsWith("llm.") || path === "dashboard.pmMonthlySummary"
    || path === "reports.technicianMonthlyReport" || path === "maintenanceReports.technicianMonthlyReport";
}
