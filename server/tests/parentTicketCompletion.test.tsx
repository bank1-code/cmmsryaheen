import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { countPendingSubTicketTasks, summarizeSubTicketFamily, TICKET_CLOSED_STATUSES } from "../../shared/ticketUiRules";
import { APP_ROLE, MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT } from "../../shared/roles";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";

// No environment, database driver connection, notifications or external services run.
const state = vi.hoisted(() => ({
  parent: {} as any,
  tasks: [] as any[],
  children: [] as any[],
  departments: [] as any[],
  assignees: [] as any[],
  queryRows: [] as any[][],
  selections: [] as any[],
  conditions: [] as any[],
}));
vi.mock("../_core/env", () => ({ ENV: {} }));
vi.mock("../_core/db/client", () => ({ getDb: vi.fn(async () => ({
  select(fields: any) {
    state.selections.push(fields);
    const rows = state.queryRows.shift() ?? [];
    const query: any = { then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject) };
    for (const method of ["from", "leftJoin", "where", "orderBy", "limit", "offset"]) query[method] = () => query;
    query.where = (condition: any) => { state.conditions.push(condition); return query; };
    return query;
  },
})) }));
vi.mock("../_core/db", () => ({
  getDb: vi.fn(async () => ({ execute: async () => [[{ taskId: 12, title: "Network" }]] })),
  getTicketById: vi.fn(async () => state.parent),
  getUsersByRole: vi.fn(async (role: string) => role === "it_manager" ? [{id:101, role, isActive:1}] : []),
  getCenterCategoryById: vi.fn(async () => ({ id: 9, systemKey: "it", isActive: 1 })),
  getNextTicketNumber: vi.fn(async () => "MT-1"),
  createTicketDepartments: vi.fn(),
  notifyManagementTicketEvent: vi.fn(),
  getUserById: vi.fn(async (id: number) => ({
    id, role: id === 101 ? "it_manager" : id === 104 ? "technician" : "it_member", isActive: id === 103 ? 0 : 1,
  })),
  getTicketDepartmentById: vi.fn(async (id: number) => state.departments.find(d => d.id === id)),
  getTicketTaskById: vi.fn(async (id: number) => state.tasks.find(t => t.id === id)),
  getTaskAssignees: vi.fn(async (id: number) => state.assignees.filter(a => a.taskId === id)),
  lockTicketForSubTicketSequence: vi.fn(),
  lockTicketDepartmentForTaskSequence: vi.fn(),
  lockTicketTaskForPromotion: vi.fn(),
  getNextDepartmentTaskNumber: vi.fn(async () => 1),
  createTicketTask: vi.fn(async () => 12),
  replaceTicketTaskAssignees: vi.fn(),
  syncSingleTicketItem: vi.fn(async () => true),
  allocateNextSubTicketSequence: vi.fn(async () => 1),
  createTicket: vi.fn(async () => 3),
  createTicketItem: vi.fn(),
  getTicketDepartments: vi.fn(async () => state.departments),
  getTicketTasks: vi.fn(async () => state.tasks),
  getTaskAssigneesForTasks: vi.fn(async () => state.assignees),
  getSubTicketsByParent: vi.fn(async () => state.children),
  withTransaction: vi.fn(async (work: any) => work({})),
  updateTicket: vi.fn(async () => undefined),
  getTicketItems: vi.fn(async () => []),
  isUserAssignedToTicketTasks: vi.fn(async (id: number, source: number | null, uid: number) =>
    id === state.parent.id && state.assignees.some(a => a.userId === uid && state.tasks.some(t => t.id === a.taskId))),
  updateTicketItem: vi.fn(async () => undefined),
  updateTicketDepartment: vi.fn(async () => undefined),
  updateTicketTask: vi.fn(async () => undefined),
  addTicketStatusHistory: vi.fn(async () => undefined),
  createAuditLog: vi.fn(async () => undefined),
  createNotification: vi.fn(async () => undefined),
  getTicketWorkflowManagerUsers: vi.fn(async () => []),
}));
vi.mock("../services/translation/translation", () => ({ detectLanguage: vi.fn(async () => "ar") }));
vi.mock("../services/translation/translationEngine", () => ({ queueTranslation: vi.fn(async () => undefined) }));
vi.mock("../routers/_shared/router-helpers", () => ({ notifyTicketSupervisor: vi.fn(async () => undefined) }));
vi.mock("../routers/purchase/ticket-purchase-workflow", () => ({ assertPathBMaterialsDeliveredToTechnician: vi.fn() }));
vi.mock("../pmv2/tickets/closure-sync-service", () => ({ pmv2TicketClosureSyncService: { syncClosedTicketWithDb: vi.fn() } }));

vi.mock("../services/improvement-ideas/execution", () => ({
  prepareIdeaExecution: vi.fn(async () => ({id: 5})), linkCreatedExecution: vi.fn(), assertNotTrackedIdeaSource: vi.fn(),
}));
vi.mock("../services/translation/localizedMasterData", () => ({ localizeNamedRecords: vi.fn() }));
import { ticketsRouter } from "../routers/tickets/tickets.router";
import { ticketsWorkflowRouter } from "../routers/tickets/tickets.workflow";
import { ticketsClosureRouter } from "../routers/tickets/tickets.closure";
import { router } from "../routers/_shared/procedures";
import { getTicketsPaginated } from "../_core/db/tickets";
import * as db from "../_core/db";
// Use the actual namespace so central capability guards see tickets.departmentPlan/closeParentTicket.
const creationApi = router({ tickets: ticketsRouter });
const workflowApi = router({ tickets: ticketsWorkflowRouter });
const closureApi = router({ tickets: ticketsClosureRouter });

function context(role: string = APP_ROLE.ADMIN) {
  return { user: { id: 101, role, name: "Isolated test", isActive: 1 }, req: {}, res: {} } as any;
}
beforeEach(() => {
  vi.clearAllMocks();
  state.parent = { id: 1, workflowModel: "department_tasks", status: "department_planning", reportedById: 101, assignedToId: 101 };
  state.tasks = [
    { id: 10, ticketDepartmentId: 1, status: "promoted", convertedTicketId: 2 },
    { id: 11, ticketDepartmentId: 2, status: "assigned", convertedTicketId: null },
  ];
  state.children = [{ id: 2, ticketNumber: "MT-TEST-01", status: "closed" }];
  state.departments = [
    { id: 1, department: DEPT.IT, responsibleManagerId: 101 },
    { id: 2, department: DEPT.GENERAL, responsibleManagerId: 102 },
  ];
  state.assignees = [{ taskId: 10, userId: 101 }, { taskId: 11, userId: 102 }];
  state.queryRows = [];
  state.selections = [];
  state.conditions = [];
});

describe("Classification and IT routing through actual procedures", () => {
  it.each(["category", "legacy", "idea", "quick"])("starts %s IT creation in triage without calling IT", async path => {
    const api = creationApi.createCaller(context()).tickets;
    const input = { title: "Printer", siteId: 1, sectionId: 2, priority: "medium" as const, beforePhotoUrl: "/before.jpg" };
    if (path === "quick") await api.createTicket({ ...input, category: "it" });
    else await api.create({ ...input, ...(path === "legacy" ? { category: "it" } : { categoryId: 9 }),
      ...(path === "idea" ? { fromIdeaId: 5 } : {}) });
    expect(vi.mocked(db.createTicket).mock.calls[0][0]).toMatchObject({
      status: "pending_triage", workflowModel: "department_tasks", category: "it",
    });
    expect(vi.mocked(db.createTicketItem).mock.calls[0][0]).toMatchObject({ status: "pending_triage" });
    expect(db.createTicketDepartments).not.toHaveBeenCalled();
    expect(db.getUsersByRole).not.toHaveBeenCalledWith("it_manager");
    expect(db.createNotification).not.toHaveBeenCalled();
  });
  it("uses the triage decision even for a ticket categorized as IT", async () => {
    Object.assign(state.parent, { status: "pending_triage", category: "it", ticketNumber: "MT-2", assignedToId: null });
    state.departments = [];
    await workflowApi.createCaller(context("maintenance_manager")).tickets.triageMulti({
      id: 1, assignments: [{ department: DEPT.GENERAL }],
    });
    expect(db.updateTicket).toHaveBeenCalledWith(1, expect.objectContaining({
      status: "department_planning", maintenanceResponsibleDepartment: DEPT.GENERAL, assignedToId: null,
    }), expect.anything());
    expect(vi.mocked(db.createTicketDepartments).mock.calls[0][0][0]).not.toHaveProperty("claimedById");
    expect(db.getUsersByRole).not.toHaveBeenCalledWith("it_manager");
  });
  it("does not leave a partially routed ticket when IT has no eligible manager", async () => {
    Object.assign(state.parent, { status: "pending_triage" });
    vi.mocked(db.getUsersByRole).mockResolvedValueOnce([]);
    await expect(workflowApi.createCaller(context("admin")).tickets.triageMulti({
      id: 1, assignments: [{ department: DEPT.IT }],
    })).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(db.createTicketDepartments).not.toHaveBeenCalled();
    expect(db.updateTicket).not.toHaveBeenCalled();
    expect(db.createNotification).not.toHaveBeenCalled();
  });
  it("only the responsible IT manager receives the routed ticket, then only the named member receives the task", async () => {
    Object.assign(state.parent, { status: "pending_triage", ticketNumber: "MT-1", assignedToId: null });
    state.departments = []; state.assignees = []; state.tasks = [];
    const input = { id: 1, assignments: [{ department: DEPT.IT }] };
    await expect(workflowApi.createCaller(context("it_member")).tickets.triageMulti(input)).rejects.toMatchObject({code:"FORBIDDEN"});
    await workflowApi.createCaller(context("maintenance_manager")).tickets.triageMulti(input);
    Object.assign(state.parent, vi.mocked(db.updateTicket).mock.calls[0][1]);
    const [plan] = vi.mocked(db.createTicketDepartments).mock.calls[0][0];
    expect(plan).toMatchObject({ department: DEPT.IT, responsibleManagerId: 101, claimedById: 101 });
    expect(state.parent).toMatchObject({ assignedToId: 101, status: "department_planning" });
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 101, relatedTicketId: 1, eventKey: "it_ticket_arrival" }));
    state.departments.push({ id: 1, ...plan });
    const manager = workflowApi.createCaller(context("it_manager")).tickets;
    const { taskId } = await manager.createDepartmentTask({ ticketId: 1, ticketDepartmentId: 1, description: "Printer" });
    state.tasks.push({id: taskId, ...vi.mocked(db.createTicketTask).mock.calls[0][0]});
    expect(db.replaceTicketTaskAssignees).not.toHaveBeenCalled();
    await manager.assignDepartmentTask({ ticketId: 1, taskId, technicianIds: [102] });
    expect(db.createNotification).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 102, relatedTicketId: 1, eventKey: "it_ticket_arrival" }));
    state.assignees.push({taskId, userId: 102});
    await manager.assignDepartmentTask({ ticketId: 1, taskId, technicianIds: [102] });
    expect(db.createNotification).toHaveBeenCalledTimes(2);
  });
});

describe("IT task planning through the protected ticket procedures", () => {
  const input = { ticketId: 1, ticketDepartmentId: 1, description: "Printer" };
  const taskRef = { ticketId: 1, taskId: 12 };
  const caller = (role: string, id = 101) => {
    const ctx = context(role);
    ctx.user.id = id;
    return workflowApi.createCaller(ctx).tickets;
  };
  beforeEach(() => {
    Object.assign(state.parent, { ticketNumber: "MT-1", assignedToId: null,
      maintenanceResponsibleDepartment: DEPT.IT, maintenanceResponsibleManagerId: 101 });
    state.departments = [{ id: 1, ticketId: 1, department: DEPT.IT, responsibleManagerId: 101, claimedById: null }];
    state.tasks = [];
    state.assignees = [];
    state.children = [];
  });
  it("blocks parent reads even with a named task, and blocks execution after reassignment", async () => {
    state.parent.assignedToId = 101;
    state.departments[0].claimedById = 101;
    state.tasks = [{ id: 12, ticketId: 1, ticketDepartmentId: 1, status: "assigned" },
      { id: 13, ticketId: 1, ticketDepartmentId: 1, status: "promoted", convertedTicketId: 5 }];
    state.children = [{ id: 5, ticketNumber: "IT-5", status: "in_progress" }];
    state.assignees = [{ taskId: 12, userId: 102 }, { taskId: 13, userId: 105 }];
    const plan = () => caller("it_member", 102).departmentPlan({ ticketId: 1 });
    await expect(plan()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(creationApi.createCaller(context("it_member")).tickets.getById({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const memberCtx = context("it_member");
    memberCtx.user.id = 102;
    await expect(creationApi.createCaller(memberCtx).tickets.myItTasks({ page: 1 })).resolves.toMatchObject({ items: [{ taskId: 12 }] });
    memberCtx.user.isActive = 0;
    await expect(creationApi.createCaller(memberCtx).tickets.myItTasks({ page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const role of ["it_manager", "admin", "technician"]) {
      await expect(creationApi.createCaller(context(role)).tickets.myItTasks({ page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect((await caller("it_manager").departmentPlan({ ticketId: 1 })).tasks).toHaveLength(2);
    state.assignees[0].userId = 105;
    await expect(plan()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("it_member", 102).promoteDepartmentTask(taskRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("creates without pickup, assigns explicitly, starts only as the assignee and closes through the manager", async () => {
    const manager = caller("it_manager");
    const member = caller("it_member", 102);
    await expect(manager.createDepartmentTask(input)).resolves.toEqual({ success: true, taskId: 12, autoAssignedToId: null });
    expect(db.replaceTicketTaskAssignees).not.toHaveBeenCalled();
    expect(db.createTicketTask).toHaveBeenCalledWith(expect.objectContaining({ status: "pending_assignment" }), expect.anything());
    expect(db.updateTicketDepartment).toHaveBeenCalledWith(1, expect.objectContaining({ claimedById: 101 }), expect.anything());
    expect(db.updateTicket).toHaveBeenCalledWith(1, expect.objectContaining({ assignedToId: 101 }), expect.anything());
    // Feed the actual writes back into our isolated read model.
    Object.assign(state.parent, vi.mocked(db.updateTicket).mock.calls[0][1]);
    Object.assign(state.departments[0], vi.mocked(db.updateTicketDepartment).mock.calls[0][1]);
    state.tasks.push({ id: 12, ...vi.mocked(db.createTicketTask).mock.calls[0][0] });
    const close = () => closureApi.createCaller(context("it_manager")).tickets.closeParentTicket({ id: 1 });
    await expect(close()).rejects.toThrow("لم تتحول");
    await expect(member.promoteDepartmentTask(taskRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const technicianIds of [[102, 101], [103], [104]]) {
      await expect(manager.assignDepartmentTask({ ...taskRef, technicianIds })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(member.assignDepartmentTask({ ...taskRef, technicianIds: [102] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.replaceTicketTaskAssignees).not.toHaveBeenCalled();
    await manager.assignDepartmentTask({ ...taskRef, technicianIds: [102] });
    expect(db.replaceTicketTaskAssignees).toHaveBeenCalledWith(12, [102], 101, expect.anything());
    state.assignees.push({ taskId: 12, userId: 102 });
    state.tasks[0].status = "assigned";
    await expect(manager.promoteDepartmentTask(taskRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(member.promoteDepartmentTask(taskRef)).resolves.toMatchObject({ ticketId: 3 });
    expect(db.createTicket).toHaveBeenCalledWith(expect.objectContaining({ assignedToId: 102, status: "in_progress", parentTicketId: 1 }), expect.anything());
    Object.assign(state.tasks[0], { status: "promoted", convertedTicketId: 3 });
    state.children.push({ id: 3, ticketNumber: "MT-1-01", status: "in_progress" });
    await expect(close()).rejects.toThrow("MT-1-01");
    state.children[0].status = "closed";
    await expect(close()).resolves.toMatchObject({ success: true });
  });
  it("preserves the current organizer and never auto-assigns the new task", async () => {
    state.departments[0].claimedById = state.parent.assignedToId = 102;
    await caller("it_member", 102).createDepartmentTask(input);
    expect(db.updateTicketDepartment).not.toHaveBeenCalled();
    expect(db.updateTicket).not.toHaveBeenCalled();
    expect(db.replaceTicketTaskAssignees).not.toHaveBeenCalled();
  });
  it("does not replace the lead department when IT is secondary", async () => {
    state.parent.maintenanceResponsibleDepartment = DEPT.GENERAL;
    await caller("admin", 501).createDepartmentTask(input);
    expect(db.updateTicketDepartment).toHaveBeenCalledWith(1, expect.objectContaining({ claimedById: 101 }), expect.anything());
    expect(db.updateTicket).not.toHaveBeenCalled();
    expect(db.syncSingleTicketItem).not.toHaveBeenCalled();
  });
  it("rejects foreign actors, closed parents, inactive managers and changed routing", async () => {
    for (const role of ["it_member", "it_manager", "maintenance_manager"]) {
      await expect(caller(role, 105).createDepartmentTask(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    state.parent.status = "closed";
    await expect(caller("it_manager").createDepartmentTask(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    state.parent.status = "department_planning";
    vi.mocked(db.getUserById).mockResolvedValueOnce({ id: 101, role: "it_manager", isActive: 0 } as any);
    await expect(caller("it_manager").createDepartmentTask(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    vi.mocked(db.getTicketDepartmentById).mockResolvedValueOnce(state.departments[0])
      .mockResolvedValueOnce({ ...state.departments[0], responsibleManagerId: 105 });
    await expect(caller("it_manager").createDepartmentTask(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.createTicketTask).not.toHaveBeenCalled();
    expect(db.updateTicketDepartment).not.toHaveBeenCalled();
  });
  it("keeps general maintenance pending without creating an IT organizer", async () => {
    state.parent.maintenanceResponsibleDepartment = state.departments[0].department = DEPT.GENERAL;
    await caller("maintenance_manager").createDepartmentTask(input);
    expect(db.createTicketTask).toHaveBeenCalledWith(expect.objectContaining({ status: "pending_assignment" }), expect.anything());
    expect(db.updateTicketDepartment).not.toHaveBeenCalled();
    expect(db.getUserById).not.toHaveBeenCalled();
  });
});

describe("Parent completion includes work not yet promoted", () => {
  it("reports one completed child and one unpromoted task as 50%, not 100%", () => {
    expect(summarizeSubTicketFamily(state.children, countPendingSubTicketTasks(state.tasks)))
      .toMatchObject({ total: 2, finished: 1, confirmed: 0, pendingTaskCount: 1, percent: 50, allFinished: false });
  });
  it("counts pending assignment as unfinished and ignores cancelled work", () => {
    expect(countPendingSubTicketTasks([
      { status: "pending_assignment", convertedTicketId: null },
      { status: "assigned", convertedTicketId: null },
      { status: "cancelled", convertedTicketId: null },
      { status: "promoted", convertedTicketId: 2 },
      { status: "completed", convertedTicketId: 3 },
    ])).toBe(2);
  });
  it("does not count a promoted task twice", () => {
    const tasks = [...state.tasks]; tasks[1] = { ...tasks[1], convertedTicketId: 3, status: "promoted" };
    expect(summarizeSubTicketFamily([...state.children, { status: "in_progress" }], countPendingSubTicketTasks(tasks)))
      .toMatchObject({ total: 2, finished: 1, percent: 50, allFinished: false });
  });
  it("reports 100% only when all children finish, without requiring requester confirmation", () => {
    expect(summarizeSubTicketFamily([{ status: "closed" }, { status: "requester_confirmed" }]))
      .toMatchObject({ total: 2, finished: 2, confirmed: 1, percent: 100, allFinished: true });
  });
  it("never treats an empty or not-yet-promoted family as complete", () => {
    for (const children of [null, undefined, []]) {
      expect(summarizeSubTicketFamily(children)).toMatchObject({ total: 0, percent: 0, allFinished: false });
      expect(summarizeSubTicketFamily(children, 2)).toMatchObject({ total: 2, percent: 0, allFinished: false });
    }
  });
  it("does not round an incomplete large family to 100%", () => {
    expect(summarizeSubTicketFamily(Array.from({ length: 200 }, () => ({ status: "closed" })), 1))
      .toMatchObject({ percent: 99, allFinished: false });
  });
  it("keeps legacy families without a task plan working", () => {
    expect(summarizeSubTicketFamily([{ status: "closed" }])).toMatchObject({ total: 1, percent: 100, allFinished: true });
    expect(summarizeSubTicketFamily([{ status: "under_inspection" }])).toMatchObject({ percent: 0, allFinished: false });
  });
});

describe("Actual departmentPlan query and closure guard", () => {
  it.each([APP_ROLE.ADMIN, APP_ROLE.TECHNICIAN, APP_ROLE.IT_MANAGER, APP_ROLE.GENERAL_MAINTENANCE_MANAGER])(
    "includes all pending work while retaining task visibility for %s", async role => {
      const plan = await workflowApi.createCaller(context(role)).tickets.departmentPlan({ ticketId: 1 });
      expect(plan.subTicketsSummary).toMatchObject({ total: 2, percent: 50, pendingTaskCount: 1, allFinished: false });
      if (role === APP_ROLE.TECHNICIAN || role === APP_ROLE.IT_MANAGER) {
        expect(plan.tasks.map((task: { id: number }) => task.id)).toEqual([10]);
        expect(plan.assignees.map((assignee: { userId: number }) => assignee.userId)).toEqual([101]);
      }
      if (role === APP_ROLE.GENERAL_MAINTENANCE_MANAGER) expect(plan.tasks).toEqual([]);
      expect(db.getTicketTasks).toHaveBeenCalledTimes(1);
    },
  );
  it("stops counting a cancelled task without changing the finished child", async () => {
    state.tasks[1].status = "cancelled";
    const plan = await workflowApi.createCaller(context()).tickets.departmentPlan({ ticketId: 1 });
    expect(plan.subTicketsSummary).toMatchObject({ total: 1, percent: 100, allFinished: true, pendingTaskCount: 0 });
  });
  it("preserves the server rejection of premature closure and performs no writes", async () => {
    await expect(closureApi.createCaller(context()).tickets.closeParentTicket({ id: 1 }))
      .rejects.toThrow("توجد مهام لم تتحول إلى بلاغات تنفيذ بعد");
    expect(db.withTransaction).not.toHaveBeenCalled();
    expect(db.updateTicket).not.toHaveBeenCalled();
  });
  it("still rejects closure while a promoted child is open", async () => {
    state.tasks[1].convertedTicketId = 3;
    state.children.push({ id: 3, ticketNumber: "MT-TEST-02", status: "in_progress" });
    await expect(closureApi.createCaller(context()).tickets.closeParentTicket({ id: 1 })).rejects.toThrow("MT-TEST-02");
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it("allows the existing authorized closure when remaining work is cancelled", async () => {
    state.tasks[1].status = "cancelled";
    await closureApi.createCaller(context()).tickets.closeParentTicket({ id: 1 });
    expect(db.updateTicket).toHaveBeenCalledWith(1, expect.objectContaining({ status: "closed" }), expect.anything());
  });
});

describe("Actual paginated list projection, without database connections", () => {
  it("scopes both count and page by the member before pagination without department-wide access", async () => {
    state.queryRows = [[{ cnt: 0 }], []];
    await getTicketsPaginated({ itMemberScopeUserId: 102 }, 1, 20);
    expect(state.conditions).toHaveLength(2);
    for (const condition of state.conditions) {
      const query = new MySqlDialect().sqlToQuery(condition);
      expect(query.sql).not.toContain("ticket_task_assignees");
      expect(query.params).toContain("sub_ticket");
      expect(query.sql).not.toContain("ticket_departments");
      expect(query.params).toContain(102);
    }
  });
  it("returns the pending count with the existing page query and keeps child scope", async () => {
    state.queryRows = [[{ total: 1 }], [{ ticket: state.parent, pendingTaskCount: "1" }], [{ ticket: { ...state.children[0], parentTicketId: 1 } }]];
    const page = await getTicketsPaginated(undefined, 1, 10, { groupSubTickets: true, childVisibilityFilters: { assignedToId: 101 } });
    expect(state.selections).toHaveLength(3);
    expect(page.tickets[0]).toMatchObject({ pendingTaskCount: 1, subTickets: [expect.objectContaining({ id: 2 })] });
    const query = new MySqlDialect().sqlToQuery(state.selections[1].pendingTaskCount);
    expect(query.sql).toContain("`ticket_tasks`.`ticketId` = `tickets`.`id`");
    expect(query.sql).toContain("`ticket_tasks`.`status` <> 'cancelled'");
    expect(query.sql).toContain("`ticket_tasks`.`convertedTicketId` is null");
    expect(summarizeSubTicketFamily((page.tickets[0] as any).subTickets, (page.tickets[0] as any).pendingTaskCount))
      .toMatchObject({ percent: 50, allFinished: false });
  });
  it("leaves ungrouped lists without the additional correlated projection", async () => {
    state.queryRows = [[{ total: 1 }], [{ ticket: state.parent }]];
    const page = await getTicketsPaginated(undefined, 1, 10);
    expect(state.selections).toHaveLength(2);
    expect(state.selections[1]).not.toHaveProperty("pendingTaskCount");
    expect(page.tickets[0]).not.toHaveProperty("pendingTaskCount");
  });
});

// Render the actual completion panel expression from TicketDetail, rather than
// duplicating its button conditions in a test-only component.
const source = readFileSync("client/src/pages/tickets/TicketDetail.tsx", "utf8");
const ast = ts.createSourceFile("TicketDetail.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let panelExpression = "";
function findPanel(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isParenthesizedExpression(node.expression) && ts.isArrowFunction(node.expression.expression)
    && node.expression.expression.body.getText(ast).includes("const summary = (departmentPlan")) panelExpression = node.getText(ast);
  ts.forEachChild(node, findPanel);
}
findPanel(ast);
const panelJs = ts.transpileModule(`(${panelExpression})`, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
function renderPanel(summary: ReturnType<typeof summarizeSubTicketFamily>, translation: any = ar, manager = true) {
  if (!panelExpression) throw new Error("Actual completion panel not found");
  const panel = vm.runInNewContext(panelJs, {
    React, departmentPlan: { subTicketsSummary: summary, pendingSubTickets: [] },
    ticket: { status: "department_planning" }, isManager: manager, isSupervisor: false,
    ticketId: 1, language: "ar", t: translation,
    closeParentTicketMut: { isPending: false, mutate: vi.fn() },
    Button: ({ children, ...props }: any) => React.createElement("button", props, children),
    CheckCircle2: () => null, Loader2: () => null,
  });
  return renderToStaticMarkup(panel);
}
describe("Actual parent completion panel", () => {
  it("shows 50% and pending task explanation, with no premature close button", () => {
    const html = renderPanel(summarizeSubTicketFamily(state.children, 1));
    expect(html).toContain("50%");
    expect(html).toContain("اكتمال مهام البلاغ الرئيسي");
    expect(html).toContain("1 / 2");
    expect(html).toContain("1 مهام بانتظار التحويل");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("اكتملت كل الفروع");
  });
  it("shows the authorized close button only after all work finishes", () => {
    const summary = summarizeSubTicketFamily([{ status: "closed" }, { status: "requester_confirmed" }]);
    expect(renderPanel(summary)).toContain("إغلاق البلاغ الرئيسي");
    expect(renderPanel(summary)).toContain("100%");
    expect(renderPanel(summary, ar, false)).not.toContain("<button");
  });
  it.each([ar, en, ur])("renders the pending explanation in each supported language", translation => {
    const html = renderPanel(summarizeSubTicketFamily([], 1), translation);
    expect(html).toContain(translation.workflow.ticket.parentTaskCompletion);
    expect(html).toContain(translation.workflow.ticket.pendingTaskPromotion.replace("{count}", "1"));
    expect(html).not.toContain("<button");
  });
});


// Render the real family badge expression, including its recorded-parent-status precedence.
const listSource = readFileSync("client/src/pages/tickets/GeneralTicketsList.tsx", "utf8");
const listAst = ts.createSourceFile("GeneralTicketsList.tsx", listSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let familyBadgeExpression = "";
function findFamilyBadge(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isParenthesizedExpression(node.expression) && ts.isArrowFunction(node.expression.expression)
    && node.expression.expression.body.getText(listAst).includes("const summary = summarizeSubTicketFamily(subTickets, ticket.pendingTaskCount)")) familyBadgeExpression = node.getText(listAst);
  ts.forEachChild(node, findFamilyBadge);
}
findFamilyBadge(listAst);
const familyBadgeJs = ts.transpileModule(`(${familyBadgeExpression})`, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
function renderFamilyBadge(status: string, subTickets: { status: string }[], translation: any = ar, pendingTaskCount = 0) {
  if (!familyBadgeExpression) throw Error("Actual family badge expression not found");
  const badge = vm.runInNewContext(familyBadgeJs, { React, ticket: { status, pendingTaskCount }, subTickets,
    TICKET_CLOSED_STATUSES, summarizeSubTicketFamily, wt: translation.workflow.ticket,
    getStatusLabel: (value: string) => translation.ticketStatus[value],
    Badge: ({ children, variant: _variant, ...props }: any) => React.createElement("span", props, children), GitBranch: () => null });
  return renderToStaticMarkup(badge);
}

describe("Actual parent list badge respects recorded closure", () => {
  it.each([ar, en, ur])("keeps an open complete family waiting for its actual parent closure in every language", translation => {
    const html = renderFamilyBadge("department_planning", [{ status: "closed" }, { status: "requester_confirmed" }], translation);
    expect(html).toContain(translation.workflow.ticket.familyAllFinished);
    expect(html).toContain("border-emerald-300");
  });
  it.each([ar, en, ur])("shows the closed or requester-confirmed parent state instead of waiting for closure in every language", translation => {
    for (const status of ["closed", "requester_confirmed"] as const) {
      const html = renderFamilyBadge(status, [{ status: "closed" }, { status: "requester_confirmed" }], translation);
      expect(html).toContain(translation.ticketStatus[status]);
      expect(html).not.toContain(translation.workflow.ticket.familyAllFinished);
      expect(html).toContain("border-emerald-300");
    }
  });
  it.each([ar, en, ur])("does not replace the recorded closed state with incomplete visible-family progress in every language", translation => {
    for (const status of ["closed", "requester_confirmed"] as const) {
      const html = renderFamilyBadge(status, [{ status: "closed" }, { status: "in_progress" }], translation, 1);
      expect(html).toContain(translation.ticketStatus[status]);
      expect(html).not.toContain(translation.workflow.ticket.familyAllFinished);
      expect(html).not.toContain("33%"); expect(html).not.toContain("border-purple-300");
    }
  });
  it.each([ar, en, ur])("retains progress for an open family with unfinished or unpromoted work", translation => {
    const children = [{ status: "closed" }, { status: "in_progress" }], pending = 1;
    const summary = summarizeSubTicketFamily(children, pending);
    const label = translation.workflow.ticket.familyProgress.replace("{percent}", String(summary.percent)).replace("{finished}", String(summary.finished)).replace("{total}", String(summary.total));
    const html = renderFamilyBadge("department_planning", children, translation, pending);
    expect(html).toContain(label); expect(html).not.toContain(translation.workflow.ticket.familyAllFinished);
    expect(html).toContain("border-purple-300");
  });
});
