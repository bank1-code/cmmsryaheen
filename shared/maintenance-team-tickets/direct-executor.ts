import type { Assignment, Snapshot, UserRef } from "./model";

/** Direct material execution uses the current ticket assignee; no synthetic team or membership. */
export function isDirectMaterialExecutor(s: Snapshot, a: Assignment, u: UserRef): boolean {
 if (!a.directExecutorId || a.teamId !== 0 || !u.active || !(a.directExecutorIds ?? [a.directExecutorId]).includes(u.id)) return false;
 const ticket=s.tickets.find(t=>t.ticketId===a.ticketId && t.ticketItemId===a.ticketItemId);
 if(!ticket || ticket.assignedToId!==a.directExecutorId) return false;
 return ticket.responsibleDepartment === "maintenance_report_department_it"
   ? u.id===a.directExecutorId && ["it_manager","it_member"].includes(u.role)
   : ticket.responsibleDepartment === "maintenance_report_department_general" && u.role === "technician";
}
export const isMaterialExecutionMember = isDirectMaterialExecutor;
