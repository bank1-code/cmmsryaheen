import type { Assignment, Snapshot, UserRef } from "./model";

/** Direct material execution uses the current ticket assignee; no synthetic team or membership. */
export function isDirectMaterialExecutor(s: Snapshot, a: Assignment, u: UserRef): boolean {
  if (!a.directExecutorId || a.teamId !== 0 || !u.active || u.id !== a.directExecutorId) return false;
  const ticket = s.tickets.find(t => t.ticketId === a.ticketId && t.ticketItemId === a.ticketItemId);
  return ticket?.responsibleDepartment === "maintenance_report_department_it"
    && ticket.assignedToId === u.id && ["it_manager", "it_member"].includes(u.role);
}

export function isMaterialExecutionMember(s: Snapshot, a: Assignment, u: UserRef): boolean {
  if (a.directExecutorId) return isDirectMaterialExecutor(s, a, u);
  const ticket = s.tickets.find(t => t.ticketId === a.ticketId && t.ticketItemId === a.ticketItemId);
  const eligible = u.role === "technician" || (["it_manager", "it_member"].includes(u.role)
    && ticket?.responsibleDepartment === "maintenance_report_department_it" && ticket.assignedToId === u.id);
  return u.active && eligible && s.teams.some(t => t.id === a.teamId && t.active)
    && s.memberships.some(m => m.teamId === a.teamId && m.userId === u.id && m.active);
}
