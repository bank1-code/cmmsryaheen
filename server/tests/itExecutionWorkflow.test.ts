import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canExecuteItSubTicket,
  canRecordItExecutionOutcome,
  canStartItSubTicket,
  itExecutionOutcomeRequiresNote,
  itExecutionOutcomeTransition,
} from "../../shared/it-execution-workflow";
import { APP_ROLE, MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT } from "../../shared/roles";

const fixture = vi.hoisted(() => ({
  ticket: {} as any,
  histories: [] as any[],
  audits: [] as any[],
  notifications: [] as any[],
  sqlResults: [] as any[],
  sqlCalls: [] as any[],
  ticketItems: [{ id: 4401, ticketId: 44 }] as any[],
  pathB: vi.fn(async () => undefined),
}));

vi.mock("../_core/db", () => ({
  withTransaction: vi.fn(async (work: any) => work({
    execute: async (statement: any) => {
      fixture.sqlCalls.push(statement);
      return fixture.sqlResults.shift() ?? [];
    },
    insert: (table: any) => ({ values: async (row: any) => {
      if (String(table).includes("ticket_status_history")) fixture.histories.push(row);
      else fixture.audits.push(row);
    } }),
  })),
  lockTicketForSubTicketSequence: vi.fn(async () => undefined),
  getTicketById: vi.fn(async (id: number) => id === fixture.ticket.id ? { ...fixture.ticket } : null),
  updateTicket: vi.fn(async (_id: number, changes: any) => Object.assign(fixture.ticket, changes)),
  syncSingleTicketItem: vi.fn(async () => true),
  getTicketItems: vi.fn(async () => fixture.ticketItems.map(item => ({ ...item }))),
  getUserById: vi.fn(async (id: number) => ({ id, role: fixture.ticket.actorRole ?? APP_ROLE.IT_MEMBER, isActive: 1 })),
  getExternalMaintenanceJobByTicketId: vi.fn(async () => ({ id: 90, status: "reinstall_in_progress" })),
  updateExternalMaintenanceJobByTicketId: vi.fn(async () => undefined),
  createNotification: vi.fn(async (row: any) => fixture.notifications.push(row)),
  getUsersByRole: vi.fn(async () => []),
}));

vi.mock("../routers/purchase/ticket-purchase-workflow", () => ({
  assertPathBMaterialsDeliveredToTechnician: fixture.pathB,
}));

import { itTeamRouter } from "../routers/tickets/it-team.router";
import { router as rpcRouter } from "../routers/_shared/procedures";

const actor = (id = 7, role = APP_ROLE.IT_MEMBER) => ({ id, role, isActive: 1, name: "IT" });
const caller = (user = actor()) => rpcRouter({tickets:itTeamRouter}).createCaller({ user, authenticatedUser: user, req: {}, res: {} } as any).tickets;

function ticket(overrides: Record<string, any> = {}) {
  return {
    id: 44,
    ticketNumber: "MT-IT-44",
    reportedById: 3,
    assignedToId: 7,
    maintenanceResponsibleDepartment: DEPT.IT,
    maintenanceResponsibleManagerId: 8,
    title: "عطل شبكة",
    siteId: 1,
    sectionId: 2,
    assetId: null,
    workflowModel: "sub_ticket",
    sourceTaskId: 12,
    status: "under_inspection",
    maintenancePath: null,
    ...overrides,
  };
}

beforeEach(() => {
  fixture.ticket = ticket();
  fixture.histories.length = 0;
  fixture.audits.length = 0;
  fixture.notifications.length = 0;
  fixture.sqlResults.length = 0;
  fixture.sqlCalls.length = 0;
  fixture.ticketItems = [{ id: 4401, ticketId: 44 }];
  fixture.pathB.mockClear();
});

describe("IT execution policy", () => {
  it("limits execution to the active named IT executor of a sub-ticket", () => {
    expect(canExecuteItSubTicket(actor(), ticket())).toBe(true);
    expect(canExecuteItSubTicket(actor(9), ticket())).toBe(false);
    expect(canExecuteItSubTicket(actor(7, APP_ROLE.TECHNICIAN), ticket())).toBe(false);
    expect(canExecuteItSubTicket({ ...actor(), isActive: 0 }, ticket())).toBe(false);
    expect(canExecuteItSubTicket(actor(), ticket({ workflowModel: "department_tasks" }))).toBe(false);
  });

  it("keeps start and outcome stages independent", () => {
    expect(canStartItSubTicket(actor(), ticket())).toBe(true);
    expect(canStartItSubTicket(actor(), ticket({ status: "in_progress" }))).toBe(false);
    expect(canRecordItExecutionOutcome(actor(), ticket({ status: "in_progress" }))).toBe(true);
    expect(canRecordItExecutionOutcome(actor(), ticket())).toBe(false);
  });

  it("maps the five outcomes without changing an existing B/C path", () => {
    expect(itExecutionOutcomeTransition("ok", null)).toEqual({ status: "closed", maintenancePath: "A" });
    expect(itExecutionOutcomeTransition("fixed", "B")).toEqual({ status: "closed", maintenancePath: "B" });
    expect(itExecutionOutcomeTransition("needs_material", null)).toEqual({ status: "work_approved", maintenancePath: "B" });
    expect(itExecutionOutcomeTransition("external", null)).toEqual({ status: "work_approved", maintenancePath: "C" });
    expect(itExecutionOutcomeTransition("blocked", null)).toEqual({ status: "in_progress", maintenancePath: null });
    expect(itExecutionOutcomeRequiresNote("fixed")).toBe(true);
    expect(itExecutionOutcomeRequiresNote("blocked")).toBe(true);
    expect(itExecutionOutcomeRequiresNote("external")).toBe(true);
    expect(itExecutionOutcomeRequiresNote("ok")).toBe(false);
  });
});

describe("IT execution RPC boundary", () => {
  it("lets an assigned maintenance technician request main-warehouse materials after path B approval", async () => {
    fixture.ticket = ticket({status:"work_approved",maintenancePath:"B",maintenanceResponsibleDepartment:DEPT.GENERAL,actorRole:APP_ROLE.TECHNICIAN});
    fixture.sqlResults.push([[{id:7}]],[[]],[[{id:7,role:APP_ROLE.TECHNICIAN,isActive:1}]],[[{id:10}]],[{insertId:501}],[],[],[]);
    await expect(caller(actor(7,APP_ROLE.TECHNICIAN)).requestExecutionMaterials({ticketId:44,items:[{itemName:"قطعة صيانة",quantity:2,unit:"قطعة"}],reason:"استكمال البلاغ"})).resolves.toEqual({success:true,assignmentId:501});
    expect(fixture.ticket).toMatchObject({status:"work_approved",maintenancePath:"B"});
  });

  it("denies a maintenance technician outside the current named assignment before stock writes", async () => {
    fixture.ticket = ticket({status:"work_approved",maintenancePath:"B",maintenanceResponsibleDepartment:DEPT.GENERAL,actorRole:APP_ROLE.TECHNICIAN});
    fixture.sqlResults.push([[]]);
    await expect(caller(actor(9,APP_ROLE.TECHNICIAN)).requestExecutionMaterials({ticketId:44,items:[{itemName:"قطعة صيانة",quantity:1,unit:"قطعة"}],reason:""})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fixture.sqlCalls).toHaveLength(1);
  });

  it("requires approved material path B before a maintenance technician can request materials", async () => {
    fixture.ticket = ticket({status:"in_progress",maintenancePath:null,maintenanceResponsibleDepartment:DEPT.GENERAL,actorRole:APP_ROLE.TECHNICIAN});
    await expect(caller(actor(7,APP_ROLE.TECHNICIAN)).requestExecutionMaterials({ticketId:44,items:[{itemName:"قطعة صيانة",quantity:1,unit:"قطعة"}],reason:""})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fixture.sqlCalls).toHaveLength(0);
  });

  it("starts an existing assigned IT sub-ticket and writes its single-item shadow", async () => {
    await expect(caller().startItExecution({ ticketId: 44 })).resolves.toEqual({ success: true });
    expect(fixture.ticket.status).toBe("in_progress");
  });

  it("denies a direct API start by another IT member", async () => {
    await expect(caller(actor(9)).startItExecution({ ticketId: 44 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.ticket.status).toBe("under_inspection");
  });

  it("closes a repaired IT ticket and notifies only its requester", async () => {
    fixture.ticket = ticket({ status: "in_progress" });
    await expect(caller().recordItExecutionOutcome({ ticketId: 44, outcome: "fixed", note: "تم استبدال الكابل", materialsUsed: "كابل شبكة" })).resolves.toMatchObject({ status: "closed", maintenancePath: "A" });
    expect(fixture.ticket).toMatchObject({ status: "closed", maintenancePath: "A", repairNotes: "تم استبدال الكابل", materialsUsed: "كابل شبكة" });
    expect(fixture.notifications).toHaveLength(1);
    expect(fixture.notifications[0].userId).toBe(3);
  });

  it("retains the material-delivery guard before closing path B", async () => {
    fixture.ticket = ticket({ status: "in_progress", maintenancePath: "B" });
    await caller().recordItExecutionOutcome({ ticketId: 44, outcome: "fixed", note: "تم الإصلاح" });
    expect(fixture.pathB).toHaveBeenCalledWith(44);
  });

  it("rejects missing evidence and a foreign direct API outcome", async () => {
    fixture.ticket = ticket({ status: "in_progress" });
    await expect(caller().recordItExecutionOutcome({ ticketId: 44, outcome: "fixed", note: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller(actor(9)).recordItExecutionOutcome({ ticketId: 44, outcome: "ok", note: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.ticket.status).toBe("in_progress");
  });

  it("saves an IT material list atomically before moving the ticket to path B", async () => {
    fixture.ticket = ticket({ status: "in_progress" });
    fixture.sqlResults.push(
      [[]],
      [[{ id: 7, role: APP_ROLE.IT_MEMBER, isActive: 1 }]],
      [[{ id: 10 }]],
      [{ insertId: 501 }],
      [],
      [],
      []
    );
    await expect(caller().requestItMaterials({
      ticketId: 44,
      items: [{ itemName: "محول شبكة", quantity: 2, unit: "قطعة" }],
      reason: "لاستكمال الإصلاح",
    })).resolves.toEqual({ success: true, assignmentId: 501 });
    expect(fixture.ticket).toMatchObject({
      status: "work_approved",
      maintenancePath: "B",
    });
    expect(fixture.sqlCalls).toHaveLength(7);
    expect(fixture.audits.at(-1)).toMatchObject({
      action: "request_it_ticket_materials",
    });
  });

  it("rejects a material request from a foreign IT account before stock workflow writes", async () => {
    fixture.ticket = ticket({ status: "in_progress" });
    await expect(caller(actor(9)).requestItMaterials({
      ticketId: 44,
      items: [{ itemName: "محول شبكة", quantity: 1, unit: "قطعة" }],
      reason: "",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.sqlCalls).toHaveLength(0);
    expect(fixture.ticket).toMatchObject({
      status: "in_progress",
      maintenancePath: null,
    });
  });

  it.each([[], [{id:10},{id:11}]])("rejects a missing or ambiguous main warehouse before creating the request", async warehouses => {
    fixture.ticket = ticket({status:"in_progress"});
    fixture.sqlResults.push([[]], [[{id:7,role:APP_ROLE.IT_MEMBER,isActive:1}]], [warehouses]);
    await expect(caller().requestItMaterials({ticketId:44,items:[{itemName:"مادة اختبار",quantity:1,unit:"قطعة"}],reason:""}))
      .rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(fixture.sqlCalls).toHaveLength(3);
    expect(fixture.ticket.maintenancePath).toBeNull();
  });

  it("rechecks current active role inside the request transaction", async () => {
    fixture.ticket = ticket({status:"in_progress"});
    fixture.sqlResults.push([[]], [[{id:7,role:APP_ROLE.IT_MEMBER,isActive:0}]]);
    await expect(caller().requestItMaterials({ticketId:44,items:[{itemName:"مادة اختبار",quantity:1,unit:"قطعة"}],reason:""}))
      .rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fixture.sqlCalls).toHaveLength(2);
    expect(fixture.ticket.maintenancePath).toBeNull();
  });

  it("refuses a duplicate material context before resolving stock or writing", async () => {
    fixture.ticket = ticket({status:"in_progress"}); fixture.sqlResults.push([[{id:501}]]);
    await expect(caller().requestItMaterials({ticketId:44,items:[{itemName:"مادة اختبار",quantity:1,unit:"قطعة"}],reason:""}))
      .rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(fixture.sqlCalls).toHaveLength(1);
  });
});
