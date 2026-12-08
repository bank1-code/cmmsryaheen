/** Keep workflow selectors usable without exposing account contact or identity fields. */
export function userDirectoryForActor<T extends Record<string, any>>(rows: T[], role: string): T[] {
  if (["owner", "admin", "warehouse"].includes(role)) return rows;
  return rows.map(user => ({
    id: user.id,
    name: user.name || user.username || `#${user.id}`,
    role: user.role,
    isActive: user.isActive,
    specialty: user.specialty,
  } as T));
}
