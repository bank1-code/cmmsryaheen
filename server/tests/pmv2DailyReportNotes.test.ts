import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  db: undefined as any, tables: {} as Record<string, any[]>, reads: [] as any[], timeline: vi.fn(), names: vi.fn(), members: vi.fn(),
}));
vi.mock("../_core/db/client", () => ({ getDb: async () => f.db }));
vi.mock("../pmv2/tracking/timeline-service", () => ({ pmv2TaskTimelineService: { getForManagement: f.timeline } }));
vi.mock("../pmv2/translation-queue", () => ({ queuePmv2Translation: vi.fn() }));
vi.mock("../pmv2/simplified/feature", () => ({ isPmv2SimplifiedEnabled: () => false }));
vi.mock("../pmv2/security/team-membership-list", () => ({ listPmv2Members: f.members }));
vi.mock("../pmv2/security/unified-team-names", () => ({ loadUnifiedTeamNames: f.names }));

import { Pmv2DailyReportService } from "../pmv2/reports/daily-report-service";

const date = "2026-12-01";
const action = (id: number, kind: string, note: string | null, overrides = {}) => ({
  id, taskId: 1, taskItemId: 101, taskItemTitle: "مهمة اختبار", visitId: 10, action: kind, result: null, note,
  performedById: 7, performerName: "الفني", createdAt: `2026-12-01T10:${String(id).padStart(2, "0")}:00Z`, ...overrides,
});
const humanNotes = ["  أحتاج قطعتين لإتمام الإصلاح  ", "  تم التركيب واختبار النتيجة  "];
function fixtureActions() {
  const metadata = ["material_route_decision", "material_request_created", "material_identity_resolved", "material_issue_link_pending", "material_issue_linked", "material_consumption_declared", "material_return_part_linked", "material_consumption_finalized", "material_return_completed"];
  return [
    action(1, "start_execution", null), action(2, "resume_execution", "   "),
    action(3, "submit_result", humanNotes[0], { result: "needs_material" }),
    action(4, "submit_result", humanNotes[1], { result: "fixed" }),
    ...metadata.map((kind, index) => action(index + 5, kind, JSON.stringify({ materialRequestItemId: 120001, lotId: 300002, qty: 1 }), { performedById: 9, performerName: "المستودع" })),
  ];
}

// Actual service and Drizzle query construction; only rows returned by storage
// are fixtures. Each awaited SELECT is recorded without a database connection.
function storage() {
  const dialect = new MySqlDialect();
  return { select: () => {
    let table = "", condition: any;
    const query: any = {
      from(value: any) { table = getTableName(value); return query; },
      innerJoin() { return query; }, leftJoin() { return query; },
      where(value: any) { condition = value; return query; }, orderBy() { return query; }, limit() { return query; },
      then(resolve: any, reject: any) {
        f.reads.push({ table, ...(condition ? dialect.sqlToQuery(condition) : {}) });
        return Promise.resolve(f.tables[table] ?? []).then(resolve, reject);
      },
    };
    return query;
  } };
}

beforeEach(() => {
  vi.clearAllMocks(); f.reads = []; f.db = storage();
  f.tables = {
    pmv2_tasks: [{ id: 1, taskNumber: "PMV2-fixture", dueDate: date, status: "completed", teamId: 1, teamCode: "فريق", checklistId: 3, checklistName: "قائمة", siteName: "موقع", sectionName: "قسم", assetName: null }],
    pmv2_task_items: [{ id: 101, taskId: 1, title: "مهمة اختبار", status: "completed", result: "fixed", sortOrder: 1 }],
    pmv2_item_actions: fixtureActions(),
    pmv2_visits: [{ id: 10, taskId: 1, startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T10:30:00Z" }],
    pmv2_visit_members: [{ visitId: 10, userId: 7, isLeader: 1, name: "الفني" }],
    pmv2_team_members: [{ teamId: 1 }], pmv2_daily_report_reviews: [],
  };
  f.names.mockResolvedValue(new Map([[1, "الفريق الموحد"]]));
  f.timeline.mockResolvedValue({ summary: { currentResponsibility: { role: "warehouse", since: "2026-12-01T10:00:00Z" }, totalAgeMinutes: 30 } });
});

describe("PMV2 daily technician notes use action meaning, not text shape", () => {
  it("projects only the two human notes from the actual 13-action material cycle", async () => {
    const actionsBefore = JSON.stringify(f.tables.pmv2_item_actions);
    const report = await new Pmv2DailyReportService().getDailyReport({ date });
    expect(report.tasks).toHaveLength(1);
    expect(report.tasks[0].notes).toEqual([
      { actionId: 3, taskItemId: 101, taskItemTitle: "مهمة اختبار", note: humanNotes[0].trim(), performedById: 7, performedByName: "الفني", at: "2026-12-01T10:03:00.000Z" },
      { actionId: 4, taskItemId: 101, taskItemTitle: "مهمة اختبار", note: humanNotes[1].trim(), performedById: 7, performedByName: "الفني", at: "2026-12-01T10:04:00.000Z" },
    ]);
    expect(f.tables.pmv2_item_actions).toHaveLength(13);
    expect(JSON.stringify(f.tables.pmv2_item_actions)).toBe(actionsBefore);
    expect(report.tasks[0]).toMatchObject({ activityToday: true, outcome: "completed", teamCode: "الفريق الموحد", visitMinutesToday: 30 });
    expect(report.tasks[0].participants.map(member => member.userId)).toEqual([7, 9]);
    expect(report.summary).toMatchObject({ completedToday: 1, techniciansActive: 2, visitMinutesToday: 30 });
    expect(f.reads.map(read => read.table)).toEqual(["pmv2_tasks", "pmv2_task_items", "pmv2_item_actions", "pmv2_visits", "pmv2_visit_members"]);
    expect(f.timeline).not.toHaveBeenCalled();
  });
  it.each(["start_execution", "resume_execution", "submit_result"])("retains a human-authored JSON note on %s without parsing or hiding it", async kind => {
    f.tables.pmv2_item_actions = [action(1, kind, '  {"ملاحظة":"افحص الباب"}  ')];
    const report = await new Pmv2DailyReportService().getDailyReport({ date });
    expect(report.tasks[0].notes.map(note => note.note)).toEqual(['{"ملاحظة":"افحص الباب"}']);
  });
  it.each(["material_route_decision", "material_issue_linked", "material_consumption_declared", "material_return_part_linked", "material_return_completed", "manager_return"])("does not label a %s system/action payload as a technician note even if it is plain text", async kind => {
    f.tables.pmv2_item_actions = [action(1, kind, "هذا نص داخل حدث غير فني")];
    const report = await new Pmv2DailyReportService().getDailyReport({ date });
    expect(report.tasks[0].notes).toEqual([]);
    expect(report.tasks[0].activityToday).toBe(true);
    expect(report.tasks[0].participants.map(member => member.userId)).toEqual([7]);
  });
  it("keeps the selected technician, day and task filters around the human notes", async () => {
    f.tables.pmv2_item_actions.push(action(14, "submit_result", "فني آخر", { performedById: 8 }), action(15, "submit_result", "يوم آخر", { createdAt: "2026-11-30T10:00:00Z" }));
    const report = await new Pmv2DailyReportService().getDailyReport({ date, technicianUserId: 7, teamId: 1 });
    expect(report.tasks[0].notes.map(note => note.note)).toEqual(humanNotes.map(note => note.trim()));
    expect(report.tasks[0].notes.every(note => note.performedById === 7)).toBe(true);
    expect(report.filters).toEqual({ technicianUserId: 7, teamId: 1 });
    const memberships = f.reads.find(read => read.table === "pmv2_team_members");
    expect(memberships.params).toContain(7);
    const tasks = f.reads.find(read => read.table === "pmv2_tasks");
    expect(tasks.params).toContain(1);
    expect(f.reads).toHaveLength(7);
  });
  it("keeps current timeline responsibility and participants based on all actions", async () => {
    f.tables.pmv2_tasks[0].status = "in_progress";
    const report = await new Pmv2DailyReportService().getDailyReport({ date });
    expect(f.timeline).toHaveBeenCalledOnce(); expect(f.timeline).toHaveBeenCalledWith(1);
    expect(report.tasks[0].currentResponsibility).toEqual({ role: "warehouse", since: "2026-12-01T10:00:00Z" });
    expect(report.tasks[0].totalAgeMinutes).toBe(30);
    expect(report.tasks[0].notes).toHaveLength(2);
    expect(report.tasks[0].participants.map(member => member.userId)).toEqual([7, 9]);
    expect(report.summary).toMatchObject({ workedPending: 1, techniciansActive: 2 });
  });
  it.each([null, "", "   "])("omits empty execution notes %#", async note => {
    f.tables.pmv2_item_actions = [action(1, "submit_result", note)];
    expect((await new Pmv2DailyReportService().getDailyReport({ date })).tasks[0].notes).toEqual([]);
  });
  it("does not load a task or add note queries for a technician without a team", async () => {
    f.tables.pmv2_team_members = [];
    const report = await new Pmv2DailyReportService().getDailyReport({ date, technicianUserId: 7 });
    expect(report.tasks).toEqual([]);
    expect(f.reads.map(read => read.table)).toEqual(["pmv2_team_members"]);
  });
  it("propagates a storage failure instead of returning empty technician notes", async () => {
    f.db.select = () => { throw Error("fixture report query unavailable"); };
    await expect(new Pmv2DailyReportService().getDailyReport({ date })).rejects.toThrow("fixture report query unavailable");
  });
});
