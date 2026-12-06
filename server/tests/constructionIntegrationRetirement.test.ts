import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT } from "../../shared/roles";
import { PURCHASE_NEW_REVIEW_ROLES, canReviewPurchaseItem, canResolvePurchaseItemReviewer, isRoutedPurchaseItem, purchaseReviewRoleSchema } from "../../shared/purchase-item-review";
import { purchaseReviewRoleLabels } from "../../shared/purchase-review-role-labels";
import { requirePurchaseReviewSelection, purchaseReviewRecipients, assertNoWholeOrderRevisionOfRoutedItems } from "../services/purchase-review-routing";
import { reviewRoutedPurchaseItems } from "../services/purchase-item-review";
import { TicketTeamAssignmentService } from "../maintenance-team-tickets/assignment/service";
import { canReviewPurchaseSpecifications } from "../../shared/purchase-specifications";
import { isExternalRouteReviewer } from "../../shared/external-route-review";
import { canReadExternalFollowupRole } from "../../shared/external-maintenance-followup";
import { OPERATIONAL_CREATE_ROLES } from "../../shared/operational-issues";

const f = vi.hoisted(() => ({ parent: null as any, department: null as any, item: null as any, getParent: vi.fn(), getDepartment: vi.fn(), writes: vi.fn(), transaction: vi.fn() }));
vi.mock("../_core/db", () => ({
  getTicketById: f.getParent, getTicketDepartmentById: f.getDepartment,
  getTicketItemById: async () => f.item,
  withTransaction: f.transaction, createTicketTask: f.writes, createTicket: f.writes,
  createTicketItem: f.writes, updateTicket: f.writes, updateTicketItem: f.writes,
}));
vi.mock("../services/translation/translation", () => ({ detectLanguage: vi.fn() }));
vi.mock("../services/translation/translationEngine", () => ({ queueTranslation: vi.fn() }));
vi.mock("../routers/maintenance-teams/execution.guard", () => ({ readTeamTicketExecution: async () => null, assertLegacyTeamExecutionAllowed: vi.fn() }));
vi.mock("../supplier-return-followup/path-b-replacement", () => ({ activePathBItemsAfterReplacement: async (items: unknown[]) => items }));
import { router } from "../_core/trpc";
import { ticketsWorkflowRouter } from "../routers/tickets/tickets.workflow";
import { assertCanCreateTicketLinkedPurchaseOrder } from "../routers/purchase/ticket-purchase-workflow";
import { assertTicketReadable, isTicketVisible, canManageTicketWorkflow, assertTicketItemWorkflowManageable } from "../routers/tickets/tickets.access";
const api = router({ tickets: ticketsWorkflowRouter });
const retired = "construction_procurement_manager";
const actor = (role = "owner") => ({ id: 7, role, isActive: 1, active: true });
const call = (role = "owner") => api.createCaller({ user: actor(role), authenticatedUser: actor(role), req: {}, res: {} } as any).tickets;
beforeEach(() => {
  vi.clearAllMocks(); f.parent = null; f.department = null; f.item = null;
  f.getParent.mockImplementation(async () => f.parent); f.getDepartment.mockImplementation(async () => f.department);
  f.transaction.mockImplementation(async (work: any) => work({}));
});

describe("retired construction integration boundaries with real RPC and service guards", () => {
  it("revokes pure read/write grants before fallback reads, while preserving owner historical read", async () => {
    const ticket = { id: 1, maintenanceResponsibleDepartment: DEPT.CONSTRUCTION, maintenanceResponsibleManagerId: 7, status: "work_approved" };
    const source = { getTicketItems: vi.fn() } as any;
    expect(isTicketVisible(actor(retired), ticket)).toBe(false);
    await expect(assertTicketReadable(actor(retired), ticket, "denied", source)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(source.getTicketItems).not.toHaveBeenCalled();
    expect(isTicketVisible(actor(), ticket)).toBe(true);
    await expect(assertTicketReadable(actor(), ticket, "denied", source)).resolves.toBeUndefined();
    expect(canManageTicketWorkflow(actor(), ticket)).toBe(false);
    expect(canManageTicketWorkflow(actor(), { ...ticket, maintenanceResponsibleDepartment: DEPT.GENERAL })).toBe(true);
    expect(() => assertTicketItemWorkflowManageable(actor(), { ...ticket, maintenanceResponsibleDepartment: DEPT.GENERAL }, { responsibleDepartment: DEPT.CONSTRUCTION })).toThrow();
  });
  it.each(["triage", "triageTicket", "triageMulti", "transferItTicket"] as const)("rejects new construction routing through %s before any database read/write", async method => {
    const input = method === "triageMulti" ? { id: 1, assignments: [{ department: DEPT.CONSTRUCTION, responsibleManagerId: 8 }] }
      : method === "transferItTicket" ? { id: 1, department: DEPT.CONSTRUCTION, responsibleManagerId: 8, justification: "Explicit old department attempt" }
      : { id: 1, ticketType: "internal", maintenanceResponsibleDepartment: DEPT.CONSTRUCTION, maintenanceResponsibleManagerId: 8 };
    await expect((call()[method] as any)(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.getParent).not.toHaveBeenCalled(); expect(f.transaction).not.toHaveBeenCalled(); expect(f.writes).not.toHaveBeenCalled();
  });
  it.each([DEPT.GENERAL, DEPT.IT])("keeps %s available but still denies a missing parent", async department => {
    await expect(call().triageMulti({ id: 404, assignments: [{ department }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.getParent).toHaveBeenCalledWith(404); expect(f.writes).not.toHaveBeenCalled();
  });
  it("does not grant a retired-role session routing into another department", async () => {
    await expect(call(retired).triageMulti({ id: 1, assignments: [{ department: DEPT.GENERAL }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.getParent).not.toHaveBeenCalled(); expect(f.writes).not.toHaveBeenCalled();
  });
  it("blocks even owner from adding tasks to the historical retired department without mutating it", async () => {
    f.parent = { id: 1, workflowModel: "department_tasks", status: "department_planning" };
    f.department = { id: 10, ticketId: 1, department: DEPT.CONSTRUCTION, responsibleManagerId: 8 };
    await expect(call().createDepartmentTask({ ticketId: 1, ticketDepartmentId: 10, description: "new task" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.transaction).not.toHaveBeenCalled(); expect(f.writes).not.toHaveBeenCalled();
    expect(f.department).toMatchObject({ department: DEPT.CONSTRUCTION, responsibleManagerId: 8 });
  });
  it("still rejects a foreign department instead of using a default department", async () => {
    f.parent = { id: 1, workflowModel: "department_tasks", status: "department_planning" };
    f.department = { id: 10, ticketId: 22, department: DEPT.GENERAL, responsibleManagerId: 7 };
    await expect(call().createDepartmentTask({ ticketId: 1, ticketDepartmentId: 10, description: "new task" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.transaction).not.toHaveBeenCalled(); expect(f.writes).not.toHaveBeenCalled();
  });
  it("blocks a new purchase against an unchanged retired ticket even for owner, retaining missing-parent denial", async () => {
    await expect(assertCanCreateTicketLinkedPurchaseOrder(actor(), 404)).rejects.toMatchObject({ code: "NOT_FOUND" });
    f.parent = { id: 1, maintenanceResponsibleDepartment: DEPT.CONSTRUCTION, maintenancePath: "B", status: "work_approved" };
    await expect(assertCanCreateTicketLinkedPurchaseOrder(actor(), 1)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.writes).not.toHaveBeenCalled(); expect(f.parent.maintenanceResponsibleDepartment).toBe(DEPT.CONSTRUCTION);
  });
});

function assignmentFixture(department = DEPT.GENERAL as string) {
  const context: any = { parent: { id: 1, workflowModel: "department_tasks", status: "department_planning" },
    task: { id: 2, ticketId: 1, ticketDepartmentId: 3, status: "pending_assignment", convertedTicketId: null },
    department: { id: 3, ticketId: 1, department, responsibleManagerId: 7 } };
  const port: any = { lockContext: vi.fn(async () => structuredClone(context)), existing: vi.fn(), namedAssigneeCount: vi.fn(async () => 0),
    lockTeam: vi.fn(async () => ({ id: 4, active: true, warehouseActive: true, warehouseType: "branch", memberCount: 1 })),
    create: vi.fn(async () => ({ ticketId: 20, assignmentId: 30, teamId: 4 })),
  };
  const service = new TicketTeamAssignmentService({ transaction: async (work: any) => work(port) } as any);
  return { context, port, service, input: { ticketId: 1, taskId: 2, teamId: 4, inspectionMinutes: 15 } };
}
describe("team assignment requires an explicit surviving department and exact parent", () => {
  it.each(["owner", "admin", "general_maintenance_manager"])("does not reinterpret a construction task as general for %s", async role => {
    const { context, port, service, input } = assignmentFixture(DEPT.CONSTRUCTION);
    await expect(service.assign(actor(role), input)).rejects.toMatchObject({ code: "INVALID" });
    expect(port.create).not.toHaveBeenCalled(); expect(port.lockTeam).not.toHaveBeenCalled();
    expect(context.department.department).toBe(DEPT.CONSTRUCTION);
  });
  it("preserves general assignment, exact scope and fresh consecutive requests", async () => {
    const f = assignmentFixture();
    await expect(f.service.assign(actor("general_maintenance_manager"), f.input)).resolves.toMatchObject({ ticketId: 20 });
    f.context.department.department = DEPT.CONSTRUCTION;
    await expect(f.service.assign(actor(), f.input)).rejects.toMatchObject({ code: "INVALID" });
    expect(f.port.create).toHaveBeenCalledTimes(1);
  });
  it.each(["missing", "foreign-task", "foreign-department"])("does not widen assignment for %s", async kind => {
    const f = assignmentFixture();
    if (kind === "missing") f.port.lockContext.mockResolvedValue(null);
    if (kind === "foreign-task") f.context.task.ticketId = 99;
    if (kind === "foreign-department") f.context.department.ticketId = 99;
    await expect(f.service.assign(actor(), f.input)).rejects.toMatchObject({ code: kind === "missing" ? "NOT_FOUND" : "INVALID" });
    expect(f.port.create).not.toHaveBeenCalled();
  });
});

function reviewFixture(role = "owner") {
  const row: any = { id: 1, purchaseOrderId: 10, itemName: "Historical construction material", status: "pending_review", reviewRole: retired, reviewedById: null, reviewedAt: null };
  const current = actor(role);
  const port: any = { lockOrder: vi.fn(async () => ({ id: 10, status: "pending_review" })), readItems: vi.fn(async () => [{ ...row }]),
    readUsers: vi.fn(async () => [current, { id: 99, role: "delegate", isActive: 1 }]), authorize: vi.fn(),
    updateItem: vi.fn(async (_row: any, changes: any) => { Object.assign(row, changes); return true; }), updateOrder: vi.fn(), audit: vi.fn(),
  };
  return { row, current, port, run: () => reviewRoutedPurchaseItems(current, { poId: 10, items: [{ id: 1, action: "approve", delegateId: 99 }] }, port) };
}
describe("retired purchase review route remains historical, never a legacy fallback", () => {
  it("accepts only surviving new review choices while retaining historical identity and labels", () => {
    expect(PURCHASE_NEW_REVIEW_ROLES).toEqual(["general_maintenance_manager", "senior_management"]);
    for (const role of PURCHASE_NEW_REVIEW_ROLES) expect(purchaseReviewRoleSchema.safeParse(role).success).toBe(true);
    expect(purchaseReviewRoleSchema.safeParse(retired).success).toBe(false);
    expect(() => requirePurchaseReviewSelection([{ reviewRole: retired }])).toThrow();
    expect(isRoutedPurchaseItem({ reviewRole: retired })).toBe(true);
    expect(purchaseReviewRoleLabels.ar[retired]).toBe("الإنشاءات");
    expect(() => assertNoWholeOrderRevisionOfRoutedItems([{ reviewRole: retired }])).toThrow();
  });
  it.each(["owner", "admin"])("retains the existing explicit %s review override without rewriting the old route or financial approvals", async role => {
    const f = reviewFixture(role); await f.run();
    expect(f.row).toMatchObject({ reviewRole: retired, status: "pending", reviewedById: 7, delegateId: 99 });
    expect(f.row.accountingApprovedAt).toBeUndefined(); expect(f.row.managementApprovedAt).toBeUndefined(); expect(f.port.audit).toHaveBeenCalledTimes(1);
  });
  it.each([retired, "general_maintenance_manager", "senior_management"])("never transfers an old review to %s automatically", async role => {
    const f = reviewFixture(role);
    await expect(f.run()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.port.updateItem).not.toHaveBeenCalled(); expect(f.row.reviewRole).toBe(retired);
    expect(canReviewPurchaseItem(actor(role), f.row)).toBe(false);
    expect(canResolvePurchaseItemReviewer(actor(role), { ...f.row, reviewedById: 7 })).toBe(false);
  });
  it("does not notify retired users or assign a replacement role by inference", () => {
    const recipients = purchaseReviewRecipients([actor(retired), { ...actor(), id: 8 }, { ...actor("general_maintenance_manager"), id: 9 }], [{ reviewRole: retired }]);
    expect(recipients.map(user => user.id)).toEqual([8]);
  });
  it("withdraws the retired role's specification/external/operational grants without granting general management specification review", () => {
    expect(canReviewPurchaseSpecifications(actor(retired))).toBe(false);
    expect(canReviewPurchaseSpecifications(actor("general_maintenance_manager"))).toBe(false);
    expect(canReviewPurchaseSpecifications(actor())).toBe(true);
    expect(isExternalRouteReviewer(retired)).toBe(false); expect(canReadExternalFollowupRole(retired)).toBe(false);
    expect(OPERATIONAL_CREATE_ROLES).not.toContain(retired);
    expect(isExternalRouteReviewer("general_maintenance_manager")).toBe(true); expect(OPERATIONAL_CREATE_ROLES).toContain("general_maintenance_manager");
  });
});
