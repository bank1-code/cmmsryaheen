/** Historical codes remain readable; they are no longer assignable capabilities. */
export const RETIRED_CONSTRUCTION_ROLE = "construction_procurement_manager" as const;
export const RETIRED_CONSTRUCTION_DEPARTMENT = "maintenance_report_department_construction" as const;
export const CONSTRUCTION_ROLE_RETIRED_MESSAGE = "أُلغي دور الإنشاءات والمشتريات وأوقف وصول هذا الحساب. يرجى مراجعة المالك لتعيين دور آخر صراحةً.";

export function isRetiredConstructionRole(role?: string | null): boolean {
  return role === RETIRED_CONSTRUCTION_ROLE;
}

export function isRetiredConstructionDepartment(department?: string | null): boolean {
  return department === RETIRED_CONSTRUCTION_DEPARTMENT;
}

export function isRetiredConstructionRpc(path: string): boolean {
  return path === "construction" || path.startsWith("construction.");
}

export function isRetiredConstructionPage(rawPath: string): boolean {
  const path = rawPath.split(/[?#]/, 1)[0];
  return path === "/construction" || path.startsWith("/construction/");
}

/** The old session may log out or sign into another account, never read business data. */
export function retiredConstructionRpcAllowed(role: string | null | undefined, type: string, path: string): boolean {
  return !isRetiredConstructionRole(role) || (type === "mutation" && (path === "auth.login" || path === "auth.logout"));
}
