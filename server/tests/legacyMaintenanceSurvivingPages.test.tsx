import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";

const fixture = vi.hoisted(() => ({ language: "ar", queries: [] as any[], empty: false }));
vi.mock("../../client/src/contexts/LanguageContext", () => {
  const value = () => ({ language: fixture.language, dir: fixture.language === "en" ? "ltr" : "rtl", t: fixture.language === "en" ? en : fixture.language === "ur" ? ur : ar });
  return { useTranslation: value, useLanguage: value };
});
vi.mock("wouter", () => ({ useLocation: () => ["/assets/history", vi.fn()] }));
vi.mock("../../client/src/hooks/useContentTranslation", () => ({ useStaticLabels: () => ({ getStatusLabel: (value: string) => value, getPriorityLabel: (value: string) => value, getCategoryLabel: (value: string) => value }) }));
vi.mock("../../client/src/hooks/useTranslatedField", () => ({ useTranslatedField: () => ({ getField: (row: any, key: string) => row[key] }) }));
vi.mock("../../client/src/lib/trpc", () => {
  const query = (name: string, data: () => unknown) => ({ useQuery: (input?: unknown, options?: unknown) => {
    fixture.queries.push({ name, input, options });
    return { data: data(), isLoading: false };
  } });
  // Deliberately no preventive namespace or old PM DTO fields. Rendering must
  // continue with the remaining ticket/inspection/report APIs alone.
  return { trpc: {
    assets: {
      getById: query("assets.getById", () => ({ id: 99, name: "Shared asset", assetNumber: "AST-99", status: "active" })),
      getMaintenanceHistory: query("assets.getMaintenanceHistory", () => ({ tickets: fixture.empty ? [] : [{ id: 2250008, title: "Retained repair", ticketNumber: "MT-RETAINED-99", priority: "high", status: "open", createdAt: "2026-12-06T12:00:00Z" }] })),
      getMaintenanceStats: query("assets.getMaintenanceStats", () => ({ totalTickets: fixture.empty ? 0 : 1, openTickets: fixture.empty ? 0 : 1 })),
    },
    inspectionResults: { listByAsset: query("inspectionResults.listByAsset", () => fixture.empty ? [] : [{ id: 101, severity: "low", rootCause: "Shared inspection cause", findings: "General inspection retained", createdAt: "2026-12-06T12:00:00Z" }]) },
    sites: { list: query("sites.list", () => [{ id: 1, name: "Shared site" }]) },
    sections: { list: query("sections.list", () => [{ id: 1, name: "Retained section" }]) },
    reports: {
      sectionReport: query("reports.sectionReport", () => ({ totalTickets: fixture.empty ? 0 : 2, sections: fixture.empty ? [] : [{ sectionId: 1, sectionName: "Retained section", totalTickets: 2, openTickets: 1, closedTickets: 1, urgentTickets: 1, totalAssets: 2, avgCloseTimeHours: 12, maintenanceCost: 125, emergencyCount: 2 }] })),
      technicianPerformance: query("reports.technicianPerformance", () => [{ technician: { id: 71, name: "Retained technician" }, totalAssigned: 2, completed: 1, inProgress: 1, pending: 0, completionRate: 50, performanceScore: 75, avgResolutionHours: 12, minResolutionHours: 12, maxResolutionHours: 12, categoryBreakdown: { electrical: 2 }, priorityBreakdown: { high: 2 }, monthlyTrend: [] }]),
      externalTechnicianPerformance: query("reports.externalTechnicianPerformance", () => []),
    },
  } };
});
import AssetHistory from "../../client/src/pages/assets/AssetHistory";
import SectionReport from "../../client/src/pages/reports/SectionReport";
import TechnicianReport from "../../client/src/pages/reports/TechnicianReport";

beforeEach(() => {
  fixture.language = "ar"; fixture.queries = []; fixture.empty = false;
  vi.stubGlobal("window", { location: { search: "?id=99" } });
});
afterEach(() => vi.unstubAllGlobals());

describe("shared pages after removal of legacy maintenance APIs", () => {
  it.each(["ar", "en", "ur"])("keeps asset ticket and general inspection history in %s", language => {
    fixture.language = language;
    const html = renderToStaticMarkup(<AssetHistory />);
    expect(html).toContain("Shared asset");
    expect(html).toContain("MT-RETAINED-99");
    expect(html).toContain("Retained repair");
    expect(html).toContain("General inspection retained");
    expect(html).toContain("Shared inspection cause");
    expect((html.match(/role="tab"/g) ?? []).length).toBe(1);
    expect(fixture.queries).toEqual([
      { name: "assets.getById", input: { id: 99 }, options: undefined },
      { name: "assets.getMaintenanceHistory", input: { id: 99 }, options: undefined },
      { name: "assets.getMaintenanceStats", input: { id: 99 }, options: undefined },
      { name: "inspectionResults.listByAsset", input: { assetId: 99 }, options: { enabled: true } },
    ]);
  });
  it("keeps the asset empty states without requiring old plans/work orders", () => {
    fixture.empty = true;
    const html = renderToStaticMarkup(<AssetHistory />);
    expect(html).toContain("Shared asset");
    expect(html).toContain(ar.assetHistory.noTickets);
    expect(html).toContain("لا توجد فحوصات مسجلة لهذا الأصل");
  });
  it.each(["ar", "en", "ur"])("keeps section ticket/asset/cost report and unchanged default scope in %s", language => {
    fixture.language = language;
    const html = renderToStaticMarkup(<SectionReport />);
    expect(html).toContain("Retained section");
    expect(html).toContain(`${(125).toLocaleString()} ر.س`);
    expect(html).toContain("12");
    expect((html.match(/type="date"/g) ?? []).length).toBe(2);
    expect(fixture.queries).toEqual([
      { name: "sites.list", input: undefined, options: undefined },
      { name: "reports.sectionReport", input: { siteId: undefined, dateFrom: undefined, dateTo: undefined }, options: undefined },
    ]);
  });
  it("keeps section report empty state without legacy preventive totals", () => {
    fixture.empty = true;
    const html = renderToStaticMarkup(<SectionReport />);
    expect(html).toContain("لا توجد أقسام مسجّلة");
  });
  it.each(["ar", "en", "ur"])("keeps general technician performance and five surviving tabs in %s", language => {
    fixture.language = language;
    const html = renderToStaticMarkup(<TechnicianReport />);
    expect(html).toContain("Retained technician");
    expect(html).toContain("75%");
    expect((html.match(/role="tab"/g) ?? []).length).toBe(5);
    expect(html).not.toContain('value="monthly-pm"');
    expect(fixture.queries).toEqual([
      { name: "sites.list", input: undefined, options: undefined },
      { name: "sections.list", input: undefined, options: undefined },
      { name: "reports.technicianPerformance", input: { period: "all" }, options: undefined },
      { name: "reports.externalTechnicianPerformance", input: { period: "all" }, options: undefined },
    ]);
  });
});
