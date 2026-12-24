import { sql, type SQL } from "drizzle-orm";
import {
  managementRoles,
  managementEvent,
  managementCopy,
  TICKET_CREATED,
  REPAIR_CONFIRMED,
  TASK_ASSIGNED,
} from "../../../shared/ticket-notifications";

const managers = sql.join(
  managementRoles.map(r => sql`${r}`),
  sql`,`
);

// User IDs only. assignedTechnicianId belongs to the separate technician directory.
// For task alerts the exact task must still belong to this user, even on a shared parent.
export function technicianAssignment(
  userId: number | SQL,
  ticketId: number | SQL,
  eventKey: string | SQL | null
) {
  const key = sql`COALESCE(${eventKey},'')`;
  return sql`EXISTS (SELECT 1 FROM tickets nt WHERE nt.id=${ticketId} AND (
   (LEFT(${key},${TASK_ASSIGNED.length})<>${TASK_ASSIGNED} AND
     (nt.assignedToId=${userId} OR EXISTS(SELECT 1 FROM ticket_items ni WHERE ni.ticketId=nt.id AND ni.isLegacySingleItem=0 AND nt.sourceTaskId IS NULL AND ni.assignedToId=${userId})))
   OR EXISTS (SELECT 1 FROM ticket_tasks nk INNER JOIN ticket_task_assignees na ON na.taskId=nk.id
     WHERE na.userId=${userId} AND nk.status<>'cancelled'
     AND (nk.ticketId=nt.id OR (nk.id=nt.sourceTaskId AND nk.convertedTicketId=nt.id AND nk.ticketId=nt.parentTicketId))
     AND (LEFT(${key},${TASK_ASSIGNED.length})<>${TASK_ASSIGNED} OR ${key}=CONCAT(${TASK_ASSIGNED},nk.id)))
 ))`;
}
export function ticketInbox(userId: number) {
  return sql`(notifications.relatedTicketId IS NULL OR EXISTS (
  SELECT 1 FROM users nr WHERE nr.id=${userId} AND nr.isActive=1 AND
    (nr.role<>'technician' OR ${technicianAssignment(userId, sql`notifications.relatedTicketId`, sql`notifications.eventKey`)})
    AND (notifications.relatedPoId IS NOT NULL OR nr.role NOT IN (${managers})
      OR notifications.eventKey IN (${TICKET_CREATED},${REPAIR_CONFIRMED}))
 ))`;
}

// Specialized transaction writers use this same predicate before inserting.
export function ticketRecipient(userId: number, ticketId: number) {
  return sql`FROM users nr WHERE nr.id=${userId} AND nr.isActive=1
   AND nr.role NOT IN (${managers}) AND (nr.role<>'technician' OR ${technicianAssignment(userId, ticketId, null)})`;
}
type Port = { execute(query: SQL): Promise<any> };
export async function currentTechnician(
  db: Port,
  userId: number,
  ticketId: number,
  key?: string
) {
  const [rows] = await db.execute(
    sql`SELECT 1 AS ok WHERE ${technicianAssignment(userId, ticketId, key ?? null)}`
  );
  return rows.length === 1;
}
export type AlertEvent = typeof TICKET_CREATED | typeof REPAIR_CONFIRMED;
export type TicketNotice = {
  id: number;
  userId: number;
  relatedTicketId: number;
  role: string;
  title: string;
  message: string;
  type: string;
};
// Serialize replays on the ticket and insert the full management audience as one operation.
// No user- or branch-specific scope is inherited from a previous request.
export async function recordManagementEvent(
  tx: Port,
  ticketId: number,
  actorId: number,
  event: AlertEvent
): Promise<TicketNotice[]> {
  const [[ticket]] =
    await tx.execute(sql`SELECT t.id,t.ticketNumber,t.title,t.reportedById,t.parentTicketId,t.status,t.sectionId,
  s.name region,b.name branch,u.role actorRole FROM tickets t
  JOIN users u ON u.id=${actorId} AND u.isActive=1
  JOIN sections b ON b.id=t.sectionId AND b.siteId=t.siteId JOIN sites s ON s.id=b.siteId
  WHERE t.id=${ticketId} FOR UPDATE`);
  if (!ticket || !managementEvent({ ...ticket, event, actorId })) return [];
  const copy = managementCopy(event, ticket);
  const [existing] = await tx.execute(
    sql`SELECT userId FROM notifications WHERE relatedTicketId=${ticketId} AND eventKey=${event} LIMIT 1 FOR UPDATE`
  );
  if (existing.length) return [];
  await tx.execute(sql`INSERT INTO notifications (userId,title,message,type,eventKey,relatedTicketId)
 SELECT u.id,${copy.title},${copy.message},${copy.type},${event},${ticketId}
 FROM users u WHERE u.isActive=1 AND u.role IN (${managers})`);
  const [created] =
    await tx.execute(sql`SELECT n.id,n.userId,u.role,n.relatedTicketId,n.title,n.message,n.type
  FROM notifications n JOIN users u ON u.id=n.userId WHERE n.relatedTicketId=${ticketId} AND n.eventKey=${event}
  AND u.isActive=1 AND u.role IN (${managers})`);
  return created;
}

export function rememberNotice(ids: number[], result: unknown) {
  const header = Array.isArray(result) ? result[0] : undefined;
  if (header?.affectedRows === 1 && Number(header.insertId) > 0)
    ids.push(Number(header.insertId));
}
