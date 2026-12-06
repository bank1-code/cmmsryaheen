import { initTRPC } from "@trpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only these in-memory ports may be touched. Importing live DB/env is a test failure.
const data = vi.hoisted(() => ({
  getTickets: vi.fn(), getAllUsers: vi.fn(), getAllSites: vi.fn(),
  historyRowsForTicket: vi.fn(), getTicketHistoriesByTicketIds: vi.fn(), getSections: vi.fn(), listAssets: vi.fn(),
  listPMWorkOrders: vi.fn(),
}));
vi.mock("../_core/db", () => data);
vi.mock("../_core/db/client", () => { throw new Error("Live DB forbidden in report reader tests"); });
vi.mock("../_core/env", () => { throw new Error("Live environment forbidden in report reader tests"); });
vi.mock("../_core/config", () => { throw new Error("Live configuration forbidden in report reader tests"); });
vi.mock("../services/translation/localizedMasterData", () => ({
  localizeNamedRecords: async (_kind: string, records: unknown[]) => [...records],
}));
// Exercise the real report routers, isolating their existing authorization middleware.
// No access-policy or writer is being changed by these reader-only regressions.
vi.mock("../routers/_shared/procedures", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<{ user?: { id: number; preferredLanguage: string } }>().create();
  const protectedProcedure = t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
    return next({ ctx });
  });
  return { router: t.router, protectedProcedure, managerProcedure: protectedProcedure };
});
import { reportsRouter } from "../routers/reports/reports.router";
import { analyticsRouter } from "../routers/reports/analytics.router";

const api = initTRPC.create().router({ reports: reportsRouter, analytics: analyticsRouter });
const caller = () => api.createCaller({ user: { id: 1, preferredLanguage: "ar" } } as any);
const date = (value: string) => new Date(value);
const ticket = (id: number, status: string, extra: Record<string, unknown> = {}): any => ({
  id, status, ticketNumber: "MT-2026-" + String(id).padStart(5, "0"),
  title: "صيانة " + id, category: "electrical", priority: "normal",
  workflowModel: "legacy", siteId: 1, sectionId: 11, reportedById: 1, assignedToId: 2,
  createdAt: date("2026-11-25T08:00:00Z"), closedAt: null, ...extra,
});
const history = (toStatus: string, createdAt: string, fromStatus = "assigned") => ({
  fromStatus, toStatus, createdAt: date(createdAt), changedById: 2,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date("2026-12-03T09:00:00Z"));
  data.getTickets.mockResolvedValue([]);
  data.getAllUsers.mockResolvedValue([{ id: 1, name: "مقدم البلاغ" }, { id: 2, name: "الفني" }]);
  data.getAllSites.mockResolvedValue([{ id: 1, name: "الموقع" }]);
  data.historyRowsForTicket.mockResolvedValue([]);
  // Fixture lookup only; the production router must use the single batched port.
  data.getTicketHistoriesByTicketIds.mockImplementation(async (ids: number[]) =>
    (await Promise.all(ids.map(async ticketId => (await data.historyRowsForTicket(ticketId))
      .map((row: any) => ({ ...row, ticketId }))))).flat());
  data.getSections.mockResolvedValue([{ id: 11, name: "القسم الأول", siteId: 1 }]);
  data.listAssets.mockResolvedValue([]);
  data.listPMWorkOrders.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("Monthly closure readers keep the original creation-month cohort", () => {
  it.each(["reports", "analytics"] as const)("%s counts confirmed and closed without merging their raw statuses", async namespace => {
    data.getTickets.mockResolvedValue([
      ticket(1, "closed", { closedAt: date("2026-12-01T12:00:00Z") }),
      ticket(2, "requester_confirmed", { workflowModel: "sub_ticket", parentTicketId: 1, closedAt: date("2026-12-02T12:00:00Z") }),
      ticket(3, "repaired"), ticket(4, "verified"), ticket(5, "in_progress"),
      ticket(6, "closed", { createdAt: date("2026-12-01T08:00:00Z") }),
    ]);
    const client = caller()[namespace];
    expect(await client.monthlySummary()).toEqual([
      { month: "2026-11", created: 5, closed: 2 },
      { month: "2026-12", created: 1, closed: 1 },
    ]);
    expect(await client.ticketsByStatus()).toEqual([
      { status: "closed", count: 2 }, { status: "requester_confirmed", count: 1 },
      { status: "repaired", count: 1 }, { status: "verified", count: 1 },
      { status: "in_progress", count: 1 },
    ]);
    expect(data.getTickets.mock.calls).toEqual([[], []]);
  });
  it.each(["reports", "analytics"] as const)("%s retains the empty response", async namespace => {
    expect(await caller()[namespace].monthlySummary()).toEqual([]);
  });
});

describe("Maintenance cycle closure and post-closure history", () => {
  it("counts both final states, preserves parent/sub rows, and times completion at closedAt", async () => {
    data.getTickets.mockResolvedValue([
      ticket(1, "closed", { workflowModel: "department_tasks", closedAt: date("2026-11-25T12:00:00Z") }),
      ticket(2, "requester_confirmed", { workflowModel: "sub_ticket", parentTicketId: 1, closedAt: date("2026-11-25T16:00:00Z") }),
      ticket(3, "repaired"), ticket(4, "verified"),
    ]);
    const result = await caller().reports.maintenanceCycleReport({});
    expect(result.tickets.map(row => [row.ticketId, row.isClosed])).toEqual([[1, true], [2, true], [3, false], [4, false]]);
    expect(result.closedCount).toBe(2);
    expect(result.total).toBe(4);
    expect(result.avgTotalHours).toBe(6);
    expect(result.tickets[1].totalHours).toBe(8);
    expect(result.tickets[1].closedAt).toEqual(date("2026-11-25T16:00:00Z"));
  });

  it("keeps confirmation visible without negative durations or post-closure bottlenecks", async () => {
    data.getTickets.mockResolvedValue([ticket(1, "requester_confirmed", { closedAt: date("2026-11-25T12:00:00Z") })]);
    const records = [
      history("requester_confirmed", "2026-11-28T15:00:00Z", "closed"),
      history("in_progress", "2026-11-25T08:00:00Z"),
      history("closed", "2026-11-25T12:00:00Z", "repaired"),
      history("repaired", "2026-11-25T11:00:00Z", "in_progress"),
    ];
    data.historyRowsForTicket.mockResolvedValue(records);
    const result = await caller().reports.maintenanceCycleReport({});
    const row = result.tickets[0];
    expect(row.isClosed).toBe(true);
    expect(row.totalHours).toBe(4);
    expect(row.phases.map(phase => [phase.toStatus, phase.durationHours])).toEqual([
      ["in_progress", 3], ["repaired", 1], ["closed", null], ["requester_confirmed", null],
    ]);
    expect(row.phases[3]).toMatchObject({ label: "تأكيد مقدم البلاغ", endAt: null, changedBy: "الفني", startAt: date("2026-11-28T15:00:00Z") });
    expect(row.bottleneck).toEqual({ phase: "قيد التنفيذ", hours: 3 });
    expect(result.phaseAvgs).toEqual([
      { phase: "قيد التنفيذ", avgHours: 3, count: 1 },
      { phase: "تم الإصلاح", avgHours: 1, count: 1 },
    ]);
    expect(records[0].toStatus).toBe("requester_confirmed"); // reader must not sort/mutate stored history
  });

  it("caps a prior work interval at closedAt even when no matching closed history entry exists", async () => {
    data.getTickets.mockResolvedValue([ticket(1, "requester_confirmed", { closedAt: date("2026-11-25T12:00:00Z") })]);
    data.historyRowsForTicket.mockResolvedValue([
      history("in_progress", "2026-11-25T08:00:00Z"),
      history("verified", "2026-11-26T09:00:00Z"),
      history("requester_confirmed", "2026-11-28T15:00:00Z", "closed"),
    ]);
    const result = await caller().reports.maintenanceCycleReport({});
    expect(result.tickets[0].phases.map(phase => [phase.toStatus, phase.durationHours])).toEqual([
      ["in_progress", 4], ["verified", null], ["requester_confirmed", null],
    ]);
    expect(result.tickets[0].phases[0].endAt).toEqual(date("2026-11-25T12:00:00Z"));
    expect(result.phaseAvgs).toEqual([{ phase: "قيد التنفيذ", avgHours: 4, count: 1 }]);
  });

  it.each(["closed", "requester_confirmed"])("does not invent a work duration when %s is the only history event", async status => {
    data.getTickets.mockResolvedValue([ticket(1, status, { closedAt: date("2026-11-25T12:00:00Z") })]);
    data.historyRowsForTicket.mockResolvedValue([history(status, "2026-11-28T15:00:00Z")]);
    const result = await caller().reports.maintenanceCycleReport({});
    expect(result.tickets[0].phases[0]).toMatchObject({ durationHours: null, endAt: null });
    expect(result.tickets[0].bottleneck).toBeNull();
    expect(result.phaseAvgs).toEqual([]);
  });

  it("keeps active history timing and an unfinished final phase unchanged", async () => {
    data.getTickets.mockResolvedValue([ticket(1, "in_progress")]);
    data.historyRowsForTicket.mockResolvedValue([
      history("assigned", "2026-11-25T08:00:00Z"),
      history("in_progress", "2026-11-25T10:00:00Z"),
    ]);
    const result = await caller().reports.maintenanceCycleReport({});
    expect(result.tickets[0].phases.map(phase => phase.durationHours)).toEqual([2, null]);
    expect(result.tickets[0].isClosed).toBe(false);
    expect(result.closedCount).toBe(0);
    expect(result.avgTotalHours).toBeNull();
  });

  it("preserves exact status/date/id filters and reads histories only for matching rows", async () => {
    data.getTickets.mockResolvedValue([
      ticket(1, "closed"), ticket(2, "requester_confirmed"),
      ticket(3, "requester_confirmed", { createdAt: date("2026-10-01T08:00:00Z") }),
    ]);
    const result = await caller().reports.maintenanceCycleReport({ status: "requester_confirmed", ticketId: 2, dateFrom: "2026-11-01", dateTo: "2026-11-30" });
    expect(result.tickets.map(row => row.ticketId)).toEqual([2]);
    expect(data.getTicketHistoriesByTicketIds.mock.calls).toEqual([[[2]]]);
    expect(data.getTickets.mock.calls).toEqual([[]]);
  });

  it.each([
    { status: "closed", label: "missing", closedAt: null },
    { status: "requester_confirmed", label: "missing", closedAt: null },
    { status: "closed", label: "invalid", closedAt: date("invalid") },
    { status: "requester_confirmed", label: "invalid", closedAt: date("invalid") },
  ])("excludes $status with $label closedAt from duration averages while retaining its closed count", async ({ status, closedAt }) => {
    data.getTickets.mockResolvedValue([
      ticket(1, "requester_confirmed", { closedAt: date("2026-11-25T12:00:00Z") }),
      ticket(2, status, { closedAt }),
    ]);
    data.historyRowsForTicket.mockImplementation(async (id: number) => id === 1 ? [
      history("in_progress", "2026-11-25T08:00:00Z"),
      history("closed", "2026-11-25T12:00:00Z"),
      history("requester_confirmed", "2026-11-28T15:00:00Z", "closed"),
    ] : [
      history("assigned", "2026-11-25T08:00:00Z"),
      history("in_progress", "2026-11-25T20:00:00Z"),
      history("requester_confirmed", "2026-11-28T15:00:00Z", "closed"),
    ]);
    const first = await caller().reports.maintenanceCycleReport({});
    expect(first.closedCount).toBe(2);
    expect(first.tickets[1].isClosed).toBe(true);
    expect(first.avgTotalHours).toBe(4);
    expect(first.avgTotalDays).toBe(0.2);
    expect(first.phaseAvgs).toEqual([{ phase: "قيد التنفيذ", avgHours: 4, count: 1 }]);
    if (closedAt === null) expect(first.tickets[1].totalHours).toBe(193); // retain the legacy row age
    else expect(Number.isNaN(first.tickets[1].totalHours)).toBe(true);

    vi.setSystemTime(date("2026-12-04T09:00:00Z"));
    const later = await caller().reports.maintenanceCycleReport({});
    expect(later.avgTotalHours).toBe(4);
    expect(later.avgTotalDays).toBe(0.2);
    expect(later.phaseAvgs).toEqual(first.phaseAvgs);
    if (closedAt === null) expect(later.tickets[1].totalHours).toBe(217);
  });

  it("returns null completion averages when all final records lack a trustworthy closedAt", async () => {
    data.getTickets.mockResolvedValue([ticket(1, "requester_confirmed"), ticket(2, "closed", { closedAt: date("invalid") })]);
    data.historyRowsForTicket.mockResolvedValue([
      history("assigned", "2026-11-25T08:00:00Z"),
      history("in_progress", "2026-11-25T20:00:00Z"),
    ]);
    const result = await caller().reports.maintenanceCycleReport({});
    expect(result.closedCount).toBe(2);
    expect(result.avgTotalHours).toBeNull();
    expect(result.avgTotalDays).toBeNull();
    expect(result.phaseAvgs).toEqual([]);
  });

  it("keeps the empty response contract", async () => {
    expect(await caller().reports.maintenanceCycleReport({})).toEqual({
      tickets: [], avgTotalHours: null, avgTotalDays: null, phaseAvgs: [], total: 0, closedCount: 0,
    });
  });
});

describe("Section report closure counts and averages", () => {
  it("includes confirmed in closed/average while repaired and verified keep their existing open meaning", async () => {
    data.getTickets.mockResolvedValue([
      ticket(1, "closed", { closedAt: date("2026-11-25T10:00:00Z") }),
      ticket(2, "requester_confirmed", { workflowModel: "sub_ticket", parentTicketId: 1, closedAt: date("2026-11-25T14:00:00Z") }),
      ticket(3, "repaired"), ticket(4, "verified"), ticket(5, "in_progress"),
    ]);
    const result = await caller().reports.sectionReport({});
    expect(result.totalTickets).toBe(5);
    expect(result.sections[0]).toMatchObject({ totalTickets: 5, openTickets: 3, closedTickets: 2, avgCloseTimeHours: 4 });
    expect(data.getTickets).toHaveBeenCalledWith({});
  });

  it("does not fabricate a closure timestamp for a confirmed record missing closedAt", async () => {
    data.getTickets.mockResolvedValue([ticket(1, "requester_confirmed")]);
    const result = await caller().reports.sectionReport({});
    expect(result.sections[0]).toMatchObject({ openTickets: 0, closedTickets: 1, avgCloseTimeHours: null });
  });

  it("preserves site/date boundaries, unassigned rows, assets and preventive counts", async () => {
    data.getSections.mockResolvedValue([{ id: 11, name: "القسم الأول", siteId: 1 }, { id: 22, name: "القسم الثاني", siteId: 2 }]);
    data.getTickets.mockResolvedValue([
      ticket(1, "requester_confirmed", { closedAt: date("2026-11-25T10:00:00Z"), estimatedCost: "15.5" }),
      ticket(2, "closed", { siteId: 2, sectionId: 22 }),
      ticket(3, "closed", { createdAt: date("2026-10-01T08:00:00Z") }),
      ticket(4, "requester_confirmed", { sectionId: null }),
    ]);
    data.listAssets.mockResolvedValue([{ id: 51, sectionId: 11 }]);
    data.listPMWorkOrders.mockResolvedValue([{ assetId: 51, scheduledDate: "2026-11-25", status: "completed" }]);
    const result = await caller().reports.sectionReport({ siteId: 1, dateFrom: "2026-11-01", dateTo: "2026-11-30" });
    expect(result.totalTickets).toBe(2);
    expect(result.unassignedTickets).toBe(1);
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]).toMatchObject({ totalTickets: 1, openTickets: 0, closedTickets: 1, maintenanceCost: 15.5, totalAssets: 1, preventiveCount: 1, preventiveCompleted: 1 });
  });
});
