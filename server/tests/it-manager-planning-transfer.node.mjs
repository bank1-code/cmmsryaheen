import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const router = read("server/routers/tickets/tickets.router.ts");
const workflow = read("server/routers/tickets/tickets.workflow.ts");
const teamRouter = read("server/routers/tickets/it-team.router.ts");
const teamService = read("server/routers/tickets/it-team.service.ts");
const purchaseWorkflow = read("server/routers/purchase/ticket-purchase-workflow.ts");
const purchaseRouter = read("server/routers/purchase/purchase-orders.router.ts");
const detail = read("client/src/pages/tickets/TicketDetail.tsx");
const teamPanel = read("client/src/pages/tickets/ItTeamPanel.tsx");

function block(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing start marker: ${start}`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `missing end marker: ${end}`);
  return source.slice(from, to);
}

test("classification never skips triage and a manager owns the IT plan at routing", () => {
  assert.doesNotMatch(router, /createDirectItPlanningTicket|notifyItArrival/);
  assert.match(workflow, /claimedById: r.managerId/);
  assert.match(workflow, /assignedToId: organizerId/);
});

test("IT routing and assignment have one explicit recipient each", () => {
  assert.doesNotMatch(teamService, /getUsersByRole\(APP_ROLE.IT_MEMBER/);
  assert.match(teamService, /eventKey: IT_TICKET_ARRIVAL_EVENT/);
  assert.match(workflow, /notifyItArrival\(args.ticket.id, args.ticket.ticketNumber, r.managerId\)/);
  assert.match(workflow, /for \(const id of added\) await notifyItArrival/);
});

test("the old team queue cannot override the manager", () => {
  assert.doesNotMatch(teamRouter, /claimItTicket:|handoverItTicket:/);
  assert.doesNotMatch(teamPanel, /claimItTicket|handoverItTicket/);
});

test("IT tasks wait for assignment to one active executor", () => {
  const createTask = block(workflow, "createDepartmentTask:", "assignDepartmentTask:");
  assert.match(createTask, /freshDepartment\.claimedById/);
  assert.match(createTask, /status: "pending_assignment"/);
  assert.doesNotMatch(createTask, /replaceTicketTaskAssignees/);
  assert.match(createTask, /autoAssignedToId: null/);
  const assignTask = block(workflow, "assignDepartmentTask:", "promoteDepartmentTask:");
  assert.match(assignTask, /input\.technicianIds\.length !== 1/);
  assert.match(assignTask, /assertActiveItUser/);
  assert.match(assignTask, /department\.department !== MAINTENANCE_RESPONSIBLE_DEPARTMENT\.IT/);
});

test("only the assigned executor can start an IT task directly in progress", () => {
  const promote = block(workflow, "promoteDepartmentTask:", "تصحيح بلاغ صُنّف IT بالخطأ");
  assert.match(promote, /freshAssignees\.some/);
  assert.match(promote, /workflowModel:\s*"sub_ticket"/);
  assert.match(promote, /executionStartsNow = freshDepartment\.department === MAINTENANCE_RESPONSIBLE_DEPARTMENT\.IT/);
  assert.match(promote, /executionStartsNow \? "in_progress" : "under_inspection"/);
  assert.match(promote, /inspectionWorkflowStatus: executionStartsNow \? null : MAINTENANCE_INSPECTION_WORKFLOW_STATUS\.PENDING_SUBMISSION/);
  assert.match(teamPanel, /assigneeIds\.includes\(user\?\.id/);
});

test("member raises a purchase need while only the responsible manager creates the formal order", () => {
  assert.match(purchaseWorkflow, /user\.role === APP_ROLE\.IT_MEMBER/);
  assert.match(purchaseWorkflow, /ارفع احتياج الشراء إلى مدير تقنية المعلومات/);
  const submit = block(teamRouter, "submitItPurchaseNeed:", "returnItPurchaseNeed:");
  assert.match(submit, /ctx\.user\.role !== APP_ROLE\.IT_MEMBER/);
  assert.match(submit, /maintenancePath !== "B"/);
  assert.match(submit, /itPurchaseNeeds/);
  const create = block(purchaseRouter, "create: protectedProcedure", "delete: protectedProcedure");
  assert.match(create, /itPurchaseNeedId/);
  assert.match(create, /ctx\.user\.role !== APP_ROLE\.IT_MANAGER/);
  assert.match(create, /status:\s*"ordered"/);
  assert.match(teamPanel, /t\.workflow\.ticket\.submitNeedToItManager/);
  assert.match(teamPanel, /t\.workflow\.ticket\.createOfficialPo/);
});

test("transfer after triage routes only to the IT manager", () => {
  const transfer = block(teamRouter, "routeGeneralTicketToIt:", "itPurchaseNeeds:");
  assert.match(transfer, /GENERAL_MAINTENANCE_MANAGER/);
  assert.match(transfer, /CONSTRUCTION_PROCUREMENT_MANAGER/);
  assert.match(transfer, /DEPT\.GENERAL, DEPT\.CONSTRUCTION/);
  assert.match(transfer, /!\["department_planning", "under_inspection"\]\.includes/);
  assert.match(transfer, /purchase_orders/);
  assert.match(transfer, /department:\s*DEPT\.IT/);
  assert.match(transfer, /claimedById:\s*manager.id/);
  assert.match(transfer, /notifyItArrival/);
  assert.match(teamPanel, /APP_ROLE\.CONSTRUCTION_PROCUREMENT_MANAGER/);
});
