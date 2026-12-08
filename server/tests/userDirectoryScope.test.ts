import { describe, expect, it } from "vitest";
import { canRoleAccessPath } from "../../shared/roles";
import { userDirectoryForActor } from "../../shared/user-directory";

const user = { id: 7, name: "Test User", username: "private-login", email: "private@example.test", phone: "0500000000", openId: "private-id", signatureUrl: "private-signature", role: "technician", isActive: 1, specialty: "electrical" };

describe("user directory scope", () => {
  it.each(["purchase_manager", "maintenance_manager", "accountant", "senior_management"])("limits %s to workflow selection fields", role => {
    expect(userDirectoryForActor([user], role)).toEqual([{ id: 7, name: "Test User", role: "technician", isActive: 1, specialty: "electrical" }]);
    expect(canRoleAccessPath(role, "/users")).toBe(false);
    expect(canRoleAccessPath(role, "/users/")).toBe(false);
    expect(canRoleAccessPath(role, "/purchase-orders")).toBe(true);
    for (const adminPage of ["/audit-log", "/backup", "/translation-monitor"]) expect(canRoleAccessPath(role, adminPage)).toBe(false);
  });

  it.each(["owner", "admin", "warehouse"])("preserves %s's user management access", role => {
    expect(userDirectoryForActor([user], role)).toEqual([user]);
    expect(canRoleAccessPath(role, "/users")).toBe(true);
  });
  it.each(["owner", "admin", "observer"])("preserves %s's administration read pages", role => {
    for (const adminPage of ["/audit-log", "/backup", "/translation-monitor"]) expect(canRoleAccessPath(role, adminPage)).toBe(true);
  });

  it("does not mutate a shared cached directory across consecutive roles", () => {
    const cached = [user];
    expect(userDirectoryForActor(cached, "purchase_manager")[0]).not.toHaveProperty("email");
    expect(userDirectoryForActor(cached, "admin")[0]).toHaveProperty("email", "private@example.test");
    expect(userDirectoryForActor(cached, "accountant")[0]).not.toHaveProperty("email");
    expect(cached[0]).toHaveProperty("email", "private@example.test");
  });
});
