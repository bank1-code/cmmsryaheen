import { useSearch } from "wouter";
import { NamedTechnicianTickets } from "./NamedTechnicianTickets";
import ItTicketExecutionPage from "./ItTicketExecutionPage";
import TeamTicketExecutionPage from "./TeamTicketExecutionPage";
export default function AssignedMaintenanceTickets() {
 const params = new URLSearchParams(useSearch());
 if(params.has("itExecution")) return <ItTicketExecutionPage />;
 if(params.has("teamExecution")) return <TeamTicketExecutionPage />;
 return <main className="p-4"><NamedTechnicianTickets /></main>;
}
