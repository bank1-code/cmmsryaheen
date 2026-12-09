import { ticketTeamListInput, type TicketTeamListInput } from "../../../shared/maintenance-team-tickets/list";
import { TeamTicketError } from "../../../shared/maintenance-team-tickets/model";
import { canAssignTicketTeams, type TeamManagementActor } from "../../../shared/maintenance-team-tickets/team-management";
import { canReadTicketTeamExecution } from "../../../shared/maintenance-team-tickets/execution-permissions";
import type { TeamAssignmentRepository, TeamAssignmentInput, AssignmentContext } from "../../../shared/maintenance-team-tickets/assignment";

export class TicketTeamAssignmentService {
  constructor(private readonly repository: Pick<TeamAssignmentRepository, "queue" | "list">) {}
  async queue(actor: TeamManagementActor, assignmentId?: number) {
    if (!actor.active || !canReadTicketTeamExecution(actor.role)) throw new TeamTicketError("FORBIDDEN", "ليس لديك صلاحية لعرض تذاكر الفريق");
    return assignmentId == null ? this.repository.queue(actor) : this.repository.queue(actor, { assignmentId });
  }
  async list(actor: TeamManagementActor, input: TicketTeamListInput) {
    if (!actor.active || !canReadTicketTeamExecution(actor.role)) throw new TeamTicketError("FORBIDDEN", "ليس لديك صلاحية لعرض تذاكر الفريق");
    if (!this.repository.list) throw new TeamTicketError("UNAVAILABLE", "قائمة تذاكر الصيانة غير متاحة");
    return this.repository.list(actor, ticketTeamListInput.parse(input));
  }
  async warehouseRequests(actor: TeamManagementActor, search = "") {
    if (!actor.active || !["warehouse", "owner", "admin", "senior_management"].includes(actor.role))
      throw new TeamTicketError("FORBIDDEN", "طلبات مواد التذاكر للمستودع فقط");
    return this.repository.queue(actor, { materialsOnly: true, ...(search.trim() ? { search } : {}) });
  }
}
