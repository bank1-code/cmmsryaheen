import { sql } from "drizzle-orm";
import type { TeamManagementActor } from "../../../shared/maintenance-team-tickets/team-management";

/** Current named assignments and validated source-task participants; no team membership. */
export function ticketTeamQueueScope(actor: TeamManagementActor) {
 if(actor.role === "technician") return sql`k.maintenanceResponsibleDepartment='maintenance_report_department_general' AND EXISTS (SELECT 1 FROM users viewer WHERE viewer.id=${actor.id} AND viewer.role='technician' AND viewer.isActive=1) AND (k.assignedToId=${actor.id} OR EXISTS (SELECT 1 FROM ticket_task_assignees m INNER JOIN ticket_tasks task ON task.id=m.taskId WHERE m.userId=${actor.id} AND task.id=k.sourceTaskId AND task.convertedTicketId=k.id AND task.ticketId=k.parentTicketId))`;
 if(["it_manager","it_member"].includes(actor.role)) return sql`k.maintenanceResponsibleDepartment='maintenance_report_department_it' AND k.assignedToId=${actor.id} AND EXISTS (SELECT 1 FROM users viewer WHERE viewer.id=${actor.id} AND viewer.role=${actor.role} AND viewer.isActive=1)`;
 return sql`TRUE`;
}
