import { TECHNICIAN_WORKSPACE_PATH, usesTechnicianWorkspace } from "./technician-policy";

export const TICKET_CREATED = "branch_ticket_created";
export const REPAIR_CONFIRMED = "branch_repair_confirmed";
export const TASK_ASSIGNED = "maintenance_task:";
export const managementRoles = [
  "maintenance_manager",
  "general_maintenance_manager",
  "admin",
  "owner",
];
export const isNotificationManager = (role: string) =>
  managementRoles.includes(role);
export function ticketAlertPath(role: string, ticketId: number) {
  return usesTechnicianWorkspace(role)
    ? TECHNICIAN_WORKSPACE_PATH + "?ticketId=" + ticketId
    : "/tickets/" + ticketId;
}
export function addedAssignees(previous: number[], next: number[]) {
  const old = new Set(previous);
  return Array.from(new Set(next)).filter(id => !old.has(id));
}
export function managementEvent(input: {
  event: string;
  parentTicketId?: number | null;
  reportedById: number;
  actorId: number;
  actorRole: string;
  status: string;
  sectionId: number | null;
}) {
  if (
    input.parentTicketId != null ||
    !input.sectionId ||
    input.reportedById !== input.actorId
  )
    return false;
  if (input.event === TICKET_CREATED) return true;
  return (
    input.event === REPAIR_CONFIRMED &&
    input.actorRole === "purchase_manager" &&
    input.status === "requester_confirmed"
  );
}
export function managementCopy(
  event: string,
  ticket: {
    ticketNumber: string;
    title: string;
    region?: string | null;
    branch?: string | null;
  }
) {
  const created = event === TICKET_CREATED;
  return {
    title: created ? "بلاغ صيانة جديد" : "تم تأكيد الإصلاح من مدير الفرع",
    message: [ticket.region, ticket.branch, ticket.ticketNumber, ticket.title]
      .filter(Boolean)
      .join(" • "),
    type: created ? ("info" as const) : ("success" as const),
  };
}
