/** Current customer roles. Legacy codes remain readable in historical records. */
export const ROLE_CONSOLIDATION = {
  general_maintenance_manager: "maintenance_manager",
  construction_procurement_manager: "maintenance_manager",
  delegate: "delegate_manager",
  food_warehouse_manager: "warehouse",
  food_warehouse_assistant: "warehouse",
  operator: "purchase_manager",
  supervisor: "purchase_manager",
  purchase_requester: "purchase_manager",
} as const;

export const ASSIGNABLE_ROLES = [
  "owner", "admin", "executive_director", "senior_management", "observer",
  "maintenance_manager", "technician", "it_manager", "it_member",
  "purchase_manager", "delegate_manager", "accountant", "warehouse", "gate_security", "user",
] as const;

export const isAssignableRole = (role: unknown): role is typeof ASSIGNABLE_ROLES[number] =>
  typeof role === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(role);

export function canonicalRole(role: string): string {
  return ROLE_CONSOLIDATION[role as keyof typeof ROLE_CONSOLIDATION] ?? role;
}

/** Directory compatibility only; never substitute identities in authorization. */
export function directoryRoleCodes(role: string): string[] {
  const target = canonicalRole(role);
  return [target, ...Object.keys(ROLE_CONSOLIDATION).filter(old => canonicalRole(old) === target)];
}

export const ROLE_MERGED_MESSAGE = "هذا الدور دُمج في الأدوار الجديدة؛ اختر دورًا من القائمة الحالية";

/** A reviewer must remain independent after requester and reviewer roles merge. */
export function mergedRoleCanReviewOwnRequest(role: string, userId: number, requestedById?: number | null): boolean {
  return !["maintenance_manager", "purchase_manager", "warehouse"].includes(role) || Number(requestedById) !== userId;
}
