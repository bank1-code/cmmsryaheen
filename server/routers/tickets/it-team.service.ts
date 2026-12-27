import { TRPCError } from "@trpc/server";
import { APP_ROLE, isItTeamRole } from "@shared/roles";
import { IT_TICKET_ARRIVAL_EVENT } from "@shared/itTeamWorkflow";
import * as db from "../../_core/db";

export async function assertActiveItUser(id: number) {
  const user = await db.getUserById(id);
  if (!user || user.isActive === 0 || !isItTeamRole(user.role)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "اختر عضوًا نشطًا في فريق تقنية المعلومات" });
  }
  return user;
}

export async function getItManager() {
  const managers = (await db.getUsersByRole(APP_ROLE.IT_MANAGER)).filter((u: any) => u.isActive !== 0);
  if (managers.length !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يجب وجود مدير تقنية معلومات نشط واحد للفريق" });
  return managers[0];
}

// The IT inbox accepts only arrivals. An arrival is targeted at one person:
// the routed manager on triage or the newly selected executor on assignment.
export async function notifyItArrival(ticketId: number, ticketNumber: string, userId: number, taskId?: number) {
  await db.createNotification({
    userId,
    title: taskId ? "مهمة تقنية معلومات جديدة" : "بلاغ بانتظار توزيع مهام تقنية المعلومات",
    message: taskId
      ? `أُسندت إليك مهمة في البلاغ ${ticketNumber}. افتح المهمة لبدء التنفيذ.`
      : `وُجّه إليك البلاغ ${ticketNumber}. أنشئ المهام واختر منفّذ كل مهمة.`,
    type: "info", eventKey: IT_TICKET_ARRIVAL_EVENT, relatedTicketId: ticketId,
    allowItManager: true,
  });
}
