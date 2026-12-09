import { sql, type SQL } from "drizzle-orm";
import { groupReadRows, readScopeChunks } from "../../_core/authz/read-batch";
import { loadTeamReportMedia } from "../../maintenance-team-tickets/report-media";
import { ticketExecutionSession } from "../../../shared/maintenance-team-tickets/execution-session";
import type { AssignedTeamTicket } from "../../../shared/maintenance-team-tickets/assignment";
import type { TicketTeamListInput, TicketTeamListResult } from "../../../shared/maintenance-team-tickets/list";
import type { Action } from "../../../shared/maintenance-team-tickets/model";
import type { TeamManagementActor } from "../../../shared/maintenance-team-tickets/team-management";
import { ticketTeamQueueScope } from "./assignment-read-scope";

type Database = { execute(statement: SQL): Promise<unknown> };
export async function loadTicketTeamList(db: Database, actor: TeamManagementActor, input: TicketTeamListInput): Promise<TicketTeamListResult> {
 const { loadItExecutionList } = await import("./it-execution-list");
 if(input.department === "maintenance_report_department_it") return loadItExecutionList(db, actor, input);
 return {items:[],itTickets:[],total:0,page:1,pageSize:input.pageSize,options:{teams:[],executors:[],sites:[],sections:[]},departmentCounts:{general:0,construction:0,it:0}};
}
