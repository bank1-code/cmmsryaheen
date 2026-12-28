/** Exact workspace capabilities. Unknown APIs stay denied for technicians. */
export const TECHNICIAN_WORKSPACE_PATH = "/maintenance-team-tickets";
/** Shared landing screen only. IT execution retains its own API permissions. */
export const usesTechnicianWorkspace = (role?: string | null) =>
  role === "technician" || role === "it_member";

export function itMemberWorkspaceTarget(path: string) {
  const [route, search] = path.split("?", 2);
  if (["/", "/tickets", "/tickets/inbox"].includes(route)) return TECHNICIAN_WORKSPACE_PATH;
  if (route === "/notifications") return TECHNICIAN_WORKSPACE_PATH + "?notifications=1";
  const match = /^\/tickets\/([1-9]\d*)$/.exec(route);
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  const query = new URLSearchParams({ ticketId: match[1] });
  const original = new URLSearchParams(search);
  for (const key of ["workTask", "workDepartment", "workItem", "workNeed"]) {
    const value = original.get(key);
    if (value && /^[1-9]\d*$/.test(value)) query.set(key, value);
  }
  if (original.get("workAction") === "it_purchase_submit") query.set("workAction", "it_purchase_submit");
  return TECHNICIAN_WORKSPACE_PATH + "?" + query.toString();
}

export const technicianPageAllowed = (path: string) => path.split(/[?#]/, 1)[0] === TECHNICIAN_WORKSPACE_PATH;
export const TECHNICIAN_QUERY_PATHS = [
  "system.catalogMode",
  "auth.me", "notifications.summary", "notifications.list", "notifications.unreadCount", "push.getStatus", "push.getVapidPublicKey",
  "tickets.list", "tickets.listPaginated", "tickets.getById", "tickets.items", "tickets.departmentPlan",
  "tickets.materialAssignment", "tickets.history", "tickets.getConfirmation", "tickets.executionReferences", "inspectionResults.listByTicket",
  "improvementIdeas.executionReference",
  "ticketTeamAssignments.queue", "ticketTeamAssignments.list", "ticketTeamExecution.details", "ticketTeamExecution.balances",
  "ticketTeamExecution.catalog", "ticketTeamExecution.preview", "ticketTeamExecution.units",
  "attachments.list", "translation.getEntityTranslations", "translation.getBatchTranslations",
] as const;
export const TECHNICIAN_MUTATION_PATHS = [
  "auth.login", "auth.logout", "auth.changePassword", "translation.setLanguage",
  "notifications.markRead", "notifications.markAllRead", "audit.recordPwaUpdateDecision", "push.subscribe", "push.unsubscribe",
  "tickets.requestExecutionMaterials", "tickets.inspectTicket", "tickets.startRepair", "tickets.completeRepair", "tickets.startRepairForItem",
  "tickets.completeRepairForItem", "tickets.markReadyForClosure", "tickets.completeWithParts",
  "tickets.update", "tickets.confirmCompletion",
  "ticketTeamExecution.startItem", "ticketTeamExecution.resumeItem", "ticketTeamExecution.endVisit",
  "ticketTeamExecution.beginMaterialNeed", "ticketTeamExecution.registerMaterialNeed",
  "ticketTeamExecution.receive", "ticketTeamExecution.outcome",
  "attachments.add",
] as const;
export type TechnicianIdentity = { id?: number; role: string; isActive?: number };
export function technicianRpcAllowed(user: TechnicianIdentity | null | undefined, type: string, path: string): boolean {
  if (user?.role !== "technician") return true;
  if (type === "mutation" && path === "auth.logout") return true;
  if (user.isActive !== 1) return false;
  return type === "query" ? (TECHNICIAN_QUERY_PATHS as readonly string[]).includes(path)
    : type === "mutation" && (TECHNICIAN_MUTATION_PATHS as readonly string[]).includes(path);
}
export function technicianHttpAllowed(user: TechnicianIdentity | null | undefined, method: string, path: string): boolean {
  if (user?.role !== "technician") return true;
  if (user.isActive !== 1) return false;
  return (method === "POST" && path === "/api/upload")
    || (method === "GET" && /^\/api\/tickets\/[1-9]\d*\/pdf$/.test(path));
}
