import { sql, type SQL } from "drizzle-orm";
import { MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT } from "@shared/roles";

export type ItTaskCard = {
  taskId: number;
  ticketId: number;
  title: string | null;
  description: string;
  childId: number | null;
  childNumber: string | null;
  status: string;
};

// The parent ID is used only to validate promotion and resolve old links.
// Do not return parent report content, its other tasks or its attachments.
export async function readItMemberTasks(
  execute: (query: SQL) => Promise<unknown>,
  memberId: number,
  filter: { page: number; ticketId?: number; taskId?: number }
) {
  const size = 20;
  const result = await execute(sql`
    SELECT task.id AS taskId, task.ticketId, task.title, task.description,
      child.id AS childId, child.ticketNumber AS childNumber, COALESCE(child.status, task.status) AS status
    FROM ticket_task_assignees a
    INNER JOIN ticket_tasks task ON task.id = a.taskId
    INNER JOIN ticket_departments d ON d.id = task.ticketDepartmentId
      AND d.ticketId = task.ticketId AND d.department = ${DEPT.IT}
    INNER JOIN tickets p ON p.id = task.ticketId AND p.workflowModel = 'department_tasks'
    LEFT JOIN tickets child ON child.id = task.convertedTicketId
      AND child.parentTicketId = task.ticketId AND child.sourceTaskId = task.id
      AND child.workflowModel = 'sub_ticket' AND child.assignedToId = a.userId
      AND child.maintenanceResponsibleDepartment = ${DEPT.IT}
    WHERE a.userId = ${memberId} AND task.status <> 'cancelled'
      AND ((task.convertedTicketId IS NULL AND task.status = 'assigned'
        AND p.status NOT IN ('closed', 'requester_confirmed')) OR child.id IS NOT NULL)
      ${filter.ticketId ? sql`AND (task.ticketId = ${filter.ticketId} OR child.id = ${filter.ticketId})` : sql``}
      ${filter.taskId ? sql`AND task.id = ${filter.taskId}` : sql``}
    ORDER BY CASE WHEN child.status IN ('closed','requester_confirmed') THEN 1 ELSE 0 END,
      a.assignedAt DESC, task.id DESC
    LIMIT ${size + 1} OFFSET ${(filter.page - 1) * size}
  `);
  const [rows] = result as [ItTaskCard[]];
  return { items: rows.slice(0, size), more: rows.length > size };
}
