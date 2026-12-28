import { ItMemberTasks } from "./ItMemberTasks";
import { useAuth } from "@/_core/hooks/useAuth";
import { TechnicianInbox } from "./TechnicianInbox";
import { TECHNICIAN_WORKSPACE_PATH, usesTechnicianWorkspace } from "@shared/technician-policy";
import { useSearch, useLocation } from "wouter";
import { NamedTechnicianTickets } from "./NamedTechnicianTickets";
import ItTicketExecutionPage from "./ItTicketExecutionPage";
import TeamTicketExecutionPage from "./TeamTicketExecutionPage";
export default function AssignedMaintenanceTickets() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  if (params.has("itExecution")) return <ItTicketExecutionPage />;
  if (user?.role === "it_member") {
    const numberParam = (name: string) => {
      const n = Number(params.get(name));
      return Number.isSafeInteger(n) && n > 0 ? n : undefined;
    };
    const ticketId = numberParam("ticketId");
    const taskId = numberParam("workTask");
    return <main className="p-4">
      <TechnicianInbox open={params.get("notifications") === "1"} />
      <ItMemberTasks key={`${user.id}-${ticketId}-${taskId}`} ticketId={ticketId} taskId={taskId} />
    </main>;
  }
  if (params.has("teamExecution")) return <TeamTicketExecutionPage />;
  const id = Number(params.get("ticketId"));
  const technician = usesTechnicianWorkspace(user?.role);
  const selected = technician && Number.isSafeInteger(id) && id > 0 ? id : null;
  return (
    <main className="p-4">
      {technician && (
        <TechnicianInbox open={params.get("notifications") === "1"} />
      )}
      <NamedTechnicianTickets
        key={`${user?.id}-${selected ?? "list"}`}
        initialTicketId={selected}
        onCloseLinked={() =>
          navigate(TECHNICIAN_WORKSPACE_PATH, { replace: true })
        }
      />
    </main>
  );
}
