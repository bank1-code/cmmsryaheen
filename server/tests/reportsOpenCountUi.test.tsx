import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ rows: [] as Array<{ status: string; count: number }> }));
vi.mock("../../client/src/contexts/LanguageContext", async () => {
  const { default: ar } = await import("../../client/src/i18n/ar");
  return { useTranslation: () => ({ t: ar }) };
});
vi.mock("../../client/src/hooks/useContentTranslation", () => ({
  useStaticLabels: () => ({ getStatusLabel: (v: string) => v, getPriorityLabel: (v: string) => v }),
}));
vi.mock("wouter", () => ({ useLocation: () => ["/reports", vi.fn()] }));
vi.mock("recharts", () => Object.fromEntries([
  "XAxis", "YAxis", "CartesianGrid", "Tooltip", "ResponsiveContainer", "LineChart", "Line",
].map(name => [name, ({ children }: any) => <div data-chart={name}>{children}</div>])));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: {
  reports: {
    ticketsByStatus: { useQuery: () => ({ data: f.rows, isLoading: false }) },
    ticketsByPriority: { useQuery: () => ({ data: [{ priority: "medium", count: 9 }], isLoading: false }) },
    ticketsByCategory: { useQuery: () => ({ data: [] }) },
    monthlySummary: { useQuery: () => ({ data: [{ month: "2026-12", created: 9, closed: 6 }], isLoading: false }) },
  },
  tickets: { list: { useQuery: () => ({ data: [], isLoading: false }) } },
} }));
import Reports from "../../client/src/pages/reports/Reports";

function summaryValue(html: string, label: string) {
  const index = html.indexOf(label);
  expect(index).toBeGreaterThan(-1);
  const values = Array.from(html.slice(0, index).matchAll(/<span\b[^>]*>(\d+)<\/span>/g));
  return Number(values.at(-1)?.[1]);
}
beforeEach(() => { f.rows = [
  { status: "pending_triage", count: 1 }, { status: "work_approved", count: 1 },
  { status: "requester_confirmed", count: 6 }, { status: "department_planning", count: 1 },
]; });

describe("general reports open count", () => {
  it("shows three open tickets for the observed nine-ticket mix while retaining completed totals and all report panels", () => {
    const html = renderToStaticMarkup(<Reports />);
    expect(summaryValue(html, "البلاغات المفتوحة")).toBe(3);
    expect(summaryValue(html, "أنجز هذا الشهر")).toBe(6);
    expect(summaryValue(html, "بلاغات جديدة (شهر)")).toBe(9);
    expect(html).toContain("لوحة الانتباه التشغيلي");
    expect(html).toContain("requester_confirmed");
    expect(html).toContain('data-chart="LineChart"');
    expect(html).not.toContain(">نظرة عامة</button>");
    expect(html).not.toMatch(/<button[^>]*>\s*الأداء التشغيلي\s*<\/button>/);
  });
  it("excludes both closure states and legacy terminal states without hiding their distribution rows", () => {
    f.rows = [
      { status: "closed", count: 2 }, { status: "requester_confirmed", count: 3 },
      { status: "cancelled", count: 4 }, { status: "rejected", count: 5 },
      { status: "verified", count: 1 }, { status: "repaired", count: 1 }, { status: "work_approved", count: 1 },
    ];
    const html = renderToStaticMarkup(<Reports />);
    expect(summaryValue(html, "البلاغات المفتوحة")).toBe(3);
    expect(html).toContain("requester_confirmed");
    expect(html).toContain("cancelled");
  });
  it("shows zero for an empty status distribution", () => {
    f.rows = [];
    expect(summaryValue(renderToStaticMarkup(<Reports />), "البلاغات المفتوحة")).toBe(0);
  });
});
