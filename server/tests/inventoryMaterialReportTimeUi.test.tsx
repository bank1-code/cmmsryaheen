import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";

const fixture = vi.hoisted(() => ({
  language: "ar" as "ar" | "en" | "ur", time: "2026-12-06 16:20:06" as string | Date | null | undefined,
  lotTime: "2026-12-05 21:25:36" as string | Date | null | undefined,
  movementInputs: vi.fn(), costInputs: vi.fn(), analyticsInputs: vi.fn(), exports: vi.fn(), writes: vi.fn(),
}));
// Choose the actual aging tab for server rendering, without changing the page API.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, useState: (initial: any) => actual.useState(initial === "slow" ? "aging" : initial) };
});
const translations = { ar, en, ur };
const languageContext = () => ({ language: fixture.language, dir: fixture.language === "en" ? "ltr" : "rtl", t: translations[fixture.language] });
vi.mock("../../client/src/contexts/LanguageContext", () => ({ useLanguage: () => languageContext(), useTranslation: () => languageContext() }));
vi.mock("../../client/src/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "owner", isActive: 1 } }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/inventory/reports/movements", vi.fn()] }));
vi.mock("../../client/src/lib/reportExport", () => ({ downloadReportFile: fixture.exports, openReportPrintView: fixture.exports }));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: {
  inventoryReports: {
    analytics: { useQuery: (input: unknown) => {
      fixture.analyticsInputs(input);
      return { data: { generatedAt: "2026-12-06T16:25:00Z", summary: { agingLots: 3, agingUncoveredInventoryRows: 0 },
        agingRows: [1, 2, 1].map((balanceQuantity, index) => ({ lotId: index + 1, inventoryId: index + 1, lotCode: `LOT-2026-0000${index + 1}`, itemName: "Manual UAT material", balanceQuantity, unit: "قطعة", lotCreatedAt: fixture.lotTime, ageDays: 1, bucket: "0_30", category: { uncategorized: true } })),
      }, refetch: fixture.writes };
    } },
    movementMeta: { useQuery: () => ({ data: { items: [], warehouses: [] }, refetch: fixture.writes }) },
    movements: { useQuery: (input: unknown) => {
      fixture.movementInputs(input);
      return { data: {
        generatedAt: "2026-12-06T16:25:00Z", summary: { rows: 2, inQuantity: 1, outQuantity: 2, distinctItems: 1 },
        rows: [
          { transactionId: 1, createdAt: fixture.time, itemName: "Manual UAT material", quantity: 2, unit: "قطعة", transactionType: "delivery", direction: "out", reference: "DLV-2026-630002", lotCode: "LOT-2026-00001", unitCost: 2, totalCost: 4 },
          { transactionId: 2, createdAt: fixture.time, itemName: "Manual UAT material", quantity: 1, unit: "قطعة", transactionType: "return", direction: "in", reference: "RTN-2026-330003", lotCode: "LOT-2026-00001", unitCost: 2, totalCost: 2 },
        ],
      }, refetch: fixture.writes };
    } },
  },
  sites: { list: { useQuery: () => ({ data: [] }) } },
  sections: { list: { useQuery: () => ({ data: [] }) } },
  assets: { list: { useQuery: () => ({ data: [] }) } },
  materialCosts: { report: { useQuery: (input: unknown) => {
    fixture.costInputs(input);
    return { data: { enabled: true, total: 2, groups: [], summary: { issued: 4, returned: 2, net: 2, financialNet: 2, difference: 0, incomplete: 0 },
      rows: [
        { eventKey: "delivery", sourceNumber: "MT-2026-00001", source: "ticket_team", eventNumber: "DLV-2026-630002", deliveryNumber: "DLV-2026-630002", eventDate: fixture.time, itemName: "Manual UAT material", lotCode: "LOT-2026-00001", quantity: 2, unit: "قطعة", issued: 4, returned: 0, net: 4, financialNet: 4, difference: 0 },
        { eventKey: "return", sourceNumber: "MT-2026-00001", source: "ticket_team", eventNumber: "RTN-2026-330003", deliveryNumber: "DLV-2026-630002", eventDate: fixture.time, itemName: "Manual UAT material", lotCode: "LOT-2026-00001", quantity: 1, unit: "قطعة", issued: 0, returned: 2, net: -2, financialNet: -2, difference: 0 },
      ],
    }, refetch: fixture.writes };
  } } },
} }));

import InventoryMovementReport from "../../client/src/pages/inventory/InventoryMovementReport";
import MaterialExecutionCostReport from "../../client/src/pages/reports/MaterialExecutionCostReport";
import InventoryAnalyticsReport from "../../client/src/pages/inventory/InventoryAnalyticsReport";
const renderMovement = () => renderToStaticMarkup(<InventoryMovementReport />);
const renderCosts = () => renderToStaticMarkup(<MaterialExecutionCostReport />);
const renderAnalytics = () => renderToStaticMarkup(<InventoryAnalyticsReport />);
const rowFor = (html: string, reference: string) => Array.from(html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g), match => match[0]).find(row => row.includes(reference))!;
const locale = { ar: "ar-SA", en: "en-US", ur: "ur-PK" };
const expected = (instant: string, timeStyle: "short" | "medium") => new Intl.DateTimeFormat(locale[fixture.language], {
  timeZone: "Asia/Riyadh", calendar: "gregory", numberingSystem: "latn", dateStyle: "medium", timeStyle,
}).format(new Date(instant));

beforeEach(() => { fixture.language = "ar"; fixture.time = "2026-12-06 16:20:06"; fixture.lotTime = "2026-12-05 21:25:36"; vi.clearAllMocks(); });

describe(`inventory and material statement UTC times in ${process.env.TZ || "host timezone"}`, () => {
  it.each(["ar", "en", "ur"] as const)("renders DLV and the live RTN330003 time as19:20 Riyadh in %s", language => {
    fixture.language = language;
    const movements = renderMovement(), costs = renderCosts();
    for (const ref of ["DLV-2026-630002", "RTN-2026-330003"]) {
      expect(rowFor(movements, ref)).toContain(expected("2026-12-06T16:20:06Z", "short"));
      expect(rowFor(costs, ref)).toContain(expected("2026-12-06T16:20:06Z", "medium"));
    }
    expect(costs).not.toContain("2026-12-06 16:20:06");
  });

  it.each([
    "2026-12-06T16:20:06Z", "2026-12-06T19:20:06+03:00", "2026-12-06T08:20:06-08:00",
    "2026-12-06T16:20:06.000000", new Date("2026-12-06T16:20:06Z"),
  ])("preserves explicit instants, SQL microseconds and Date inputs (%s)", time => {
    fixture.time = time;
    for (const language of ["ar", "en", "ur"] as const) {
      fixture.language = language;
      expect(rowFor(renderMovement(), "RTN-2026-330003")).toContain(expected("2026-12-06T16:20:06Z", "short"));
      expect(rowFor(renderCosts(), "RTN-2026-330003")).toContain(expected("2026-12-06T16:20:06Z", "medium"));
    }
  });

  it("uses the next Riyadh calendar day without altering the recorded timestamp", () => {
    fixture.time = "2026-12-06 21:20:06";
    expect(rowFor(renderMovement(), "RTN-2026-330003")).toContain(expected("2026-12-06T21:20:06Z", "short"));
    expect(rowFor(renderCosts(), "RTN-2026-330003")).toContain(expected("2026-12-06T21:20:06Z", "medium"));
    expect(fixture.time).toBe("2026-12-06 21:20:06");
  });

  it.each([null, undefined, "", "invalid timestamp"])("keeps the actual report rows and amounts readable with missing/invalid time (%s)", time => {
    fixture.time = time;
    const movements = rowFor(renderMovement(), "RTN-2026-330003"), costs = rowFor(renderCosts(), "RTN-2026-330003");
    expect(movements).toContain("—</td>"); expect(costs).toContain("<small>—</small>");
    for (const html of [movements, costs]) {
      expect(html).toContain("LOT-2026-00001"); expect(html).not.toContain("Invalid Date"); expect(html).not.toContain("NaN");
    }
    expect(costs).toContain("-2.00");
  });

  it("only formats display: retains amounts, original records and existing query/filter inputs", () => {
    const movements = renderMovement(), costs = renderCosts();
    expect(rowFor(movements, "DLV-2026-630002")).toContain("4.00");
    expect(rowFor(costs, "RTN-2026-330003")).toContain("-2.00");
    expect(fixture.time).toBe("2026-12-06 16:20:06");
    expect(fixture.movementInputs).toHaveBeenCalledWith({ search: undefined, warehouseId: undefined, movementType: "all", direction: "all", dateFrom: undefined, dateTo: undefined, itemKey: undefined });
    expect(fixture.costInputs).toHaveBeenCalledWith({ source: "all", groupBy: "site", from: undefined, to: undefined, page: 1, siteId: undefined, sectionId: undefined, assetId: undefined });
    expect(fixture.exports).not.toHaveBeenCalled(); expect(fixture.writes).not.toHaveBeenCalled();
  });
});

describe(`analytics lot creation display in ${process.env.TZ || "host timezone"}`, () => {
  it.each(["ar", "en", "ur"] as const)("shows LOT1 created00:25 on6Dec Riyadh in %s while retaining recorded balances/age buckets", language => {
    fixture.language = language;
    const html = renderAnalytics();
    const balances = [1, 2, 1];
    for (let index = 0; index < balances.length; index++) {
      const balance = balances[index];
      const row = rowFor(html, `LOT-2026-0000${index + 1}`);
      expect(row).toContain(expected("2026-12-05T21:25:36Z", "short"));
      expect(row).toContain(`>${balance}</td>`);
      expect(row).toContain(`>${translations[language].inventoryReports.analytics.ageBuckets["0_30"]}</td>`);
    }
    expect(fixture.lotTime).toBe("2026-12-05 21:25:36");
    expect(fixture.analyticsInputs).toHaveBeenCalledWith({ search: undefined, warehouseId: undefined, category: "all", slowDays: 90, deadDays: 180, turnoverDays: 365 });
    expect(fixture.writes).not.toHaveBeenCalled(); expect(fixture.exports).not.toHaveBeenCalled();
  });

  it.each(["2026-12-05T21:25:36Z", "2026-12-06T00:25:36+03:00", "2026-12-05T13:25:36-08:00", new Date("2026-12-05T21:25:36Z")])("keeps the original lot instant for %s", time => {
    fixture.lotTime = time;
    expect(rowFor(renderAnalytics(), "LOT-2026-00001")).toContain(expected("2026-12-05T21:25:36Z", "short"));
  });

  it.each([null, undefined, "", "invalid timestamp"])("retains the lot and unknown-time label when creation time is %s", time => {
    fixture.lotTime = time;
    const row = rowFor(renderAnalytics(), "LOT-2026-00001");
    expect(row).toContain(`>${ar.inventoryReports.analytics.notAvailable}</td>`);
    expect(row).toContain(`>${ar.inventoryReports.analytics.ageBuckets["0_30"]}</td>`);
    expect(row).not.toContain("Invalid Date"); expect(row).not.toContain("NaN");
  });
});
