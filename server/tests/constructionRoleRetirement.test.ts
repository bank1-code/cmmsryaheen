import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  loginUser: vi.fn(), openUser: vi.fn(), userById: vi.fn(), updateRole: vi.fn(), updateUser: vi.fn(), saveUser: vi.fn(), audit: vi.fn(), lastSignIn: vi.fn(), upsert: vi.fn(),
  compare: vi.fn(), hash: vi.fn(), token: vi.fn(), cookie: vi.fn(), clearCookie: vi.fn(), authenticate: vi.fn(), exchange: vi.fn(), oauthUser: vi.fn(),
}));
vi.mock("../_core/db", () => ({
  getUserByUsername: f.loginUser, getUserByOpenId: f.openUser, getUserById: f.userById,
  updateUserRole: f.updateRole, updateUser: f.updateUser, createLocalUser: f.saveUser,
  createAuditLog: f.audit, updateLastSignedIn: f.lastSignIn, upsertUser: f.upsert,
  getTwoFactorSecret: async () => null,
}));
vi.mock("../_core/sdk", () => ({
  sdk: { createSessionToken: f.token, authenticateRequest: f.authenticate, exchangeCodeForToken: f.exchange, getUserInfo: f.oauthUser },
  isSessionAuthenticationError: (error: Error) => error?.name === "SessionAuthenticationError",
}));
vi.mock("bcryptjs", () => ({ default: { compare: f.compare, hash: f.hash } }));
vi.mock("../_core/cache", () => ({ cacheManager: { getOrCompute: (_key: unknown, fn: () => unknown) => fn() }, cacheKeys: { users: () => "users" }, invalidateCache: { users: vi.fn() } }));
vi.mock("../_core/cookies", () => ({ getSessionCookieOptions: () => ({ httpOnly: true, path: "/" }) }));
vi.mock("../_core/twoFactor", () => Object.fromEntries(["generateTwoFactorSecret", "verifyTwoFactorToken", "verifyBackupCode", "hashBackupCodes", "removeUsedBackupCode", "getRemainingBackupCodesCount"].map(name => [name, vi.fn()])));
vi.mock("../_core/rateLimiter", () => ({ rateLimiters: {} }));
vi.mock("../_core/twoFactorEnforcement", () => ({ getTwoFactorEnforcementStatus: () => ({ isEnforced: false }) }));
vi.mock("../services/translation/translation", () => ({ detectLanguage: async () => "ar" }));
vi.mock("../services/translation/translationEngine", () => ({ queueTranslation: async () => {} }));
vi.mock("../services/translation/localizedMasterData", () => ({ localizeNamedRecords: async (_kind: string, rows: unknown[]) => rows }));

import { APP_ROLE, canCreateCatalogItem, canCreateCatalogItemFromPurchaseOrder, canDeactivateCatalogItem, canRoleAccessPath, canRoleExecuteAllPmv2Teams, canRoleReadPurchaseCatalogStock, isMaintenanceManagerFamily } from "../../shared/roles";
import { ROLE_LABELS, ROLE_PERMISSIONS } from "../../shared/types";
import { canAccessYourWork } from "../../shared/your-work";
import { canAccessReturnsCenter } from "../../shared/returns-center";
import { canApproveTicketTeamResult, canExecuteAllTicketTeams, canReadTicketTeamExecution } from "../../shared/maintenance-team-tickets/execution-permissions";
import { canAssignTicketTeams } from "../../shared/maintenance-team-tickets/team-management";
import { businessHttpAllowed, canCreateUserRole, isBusinessGuardedRole } from "../../shared/business-role-policy";
import { CONSTRUCTION_ROLE_RETIRED_MESSAGE, RETIRED_CONSTRUCTION_ROLE as retired } from "../../shared/construction-retirement";
import { assertConstructionRoleActive, isRetiredConstructionRoleError, RetiredConstructionRoleError } from "../_core/authz/construction-retirement";
import { assertMediaAccess, mediaAccessPort } from "../_core/authz/media-access";
import { createContext } from "../_core/context";
import { registerOAuthRoutes } from "../_core/oauth";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { authRouter } from "../routers/auth/auth.router";
import { usersRouter } from "../routers/users/users.router";
import { ACTION_POLICY, PO_STATUS, VISIBILITY_POLICY, ACTIVE_ROLES } from "../_core/authz/policy";
import { isPOVisible, canPerformAction, canPerformItemAction, canResolveCreatorReturnedItem, isItemAssignedToDelegate, canRequestPOItemDelegateChange, canResolvePOItemDelegateChange, canPerformItemStatusAction } from "../_core/authz/engine";

const identity = (role: string) => ({ id: 7, role, isActive: 1, openId: "fixture-open", username: "fixture", passwordHash: "fixture-hash", name: "مستخدم تاريخي" });
const context = (role: string | null, extra = {}) => ({ req: { headers: {} }, res: { cookie: f.cookie, clearCookie: f.clearCookie }, user: role ? identity(role) : null, authenticatedUser: role ? identity(role) : null, ...extra } as any);
const read = vi.fn(() => "business"), write = vi.fn(() => true);
const api = router({ auth: authRouter, users: usersRouter,
  inventory: router({ fixture: protectedProcedure.query(read) }),
  tickets: router({ fixture: protectedProcedure.mutation(write) }),
  publicBusiness: publicProcedure.query(read),
  construction: router({ fixture: protectedProcedure.query(read) }),
});
function noWrites() { for (const fn of [f.updateRole, f.updateUser, f.saveUser, f.audit, f.lastSignIn, f.upsert, f.cookie, f.token]) expect(fn).not.toHaveBeenCalled(); }
function method(file: string, name: string) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let text = "";
  function visit(node: ts.Node) { if (ts.isMethodDeclaration(node) && node.name.getText(source) === name) text = node.getText(source); ts.forEachChild(node, visit); }
  visit(source); if (!text) throw Error(`Missing actual method ${name}`);
  return `async function ${text.replace(/^async\s+/, "")}`;
}
function declaration(file: string, name: string) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!found) throw Error(`Missing actual declaration ${name}`);
  return found.getText(source);
}
function evaluate(code: string, scope: object) { return vm.runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, scope); }

beforeEach(() => {
  vi.clearAllMocks();
  f.loginUser.mockResolvedValue(identity(retired)); f.openUser.mockResolvedValue(identity(retired)); f.userById.mockResolvedValue(identity(retired));
  f.compare.mockResolvedValue(true); f.token.mockResolvedValue("fixture-cookie"); f.saveUser.mockResolvedValue(50);
  f.exchange.mockResolvedValue({ accessToken: "fixture-oauth" }); f.oauthUser.mockResolvedValue({ openId: "fixture-open", name: "اسم محفوظ" });
});

describe("retired Construction role retains identity, loses active grants", () => {
  it("cannot regain PO visibility/actions through ownership or historical delegate/reviewer fields", () => {
    const ctx = { role: retired, userId: 7, isCreator: true, isActive: 1 };
    expect(ACTIVE_ROLES).not.toContain(retired); expect(VISIBILITY_POLICY[retired]).toBeUndefined();
    for (const status of Object.values(PO_STATUS)) {
      expect(isPOVisible(ctx, { id: 1, status, requestedById: 7 })).toBe(false);
      for (const name of Object.keys(ACTION_POLICY)) expect(canPerformAction(name as keyof typeof ACTION_POLICY, ctx, { status })).toBe(false);
    }
    for (const kind of ["editItem", "deleteItem"] as const) expect(canPerformItemAction(kind, ctx, { itemStatus: "needs_item_revision", poStatus: "revision_needed" })).toBe(false);
    expect(canResolveCreatorReturnedItem(ctx, { requestedById: 7, itemStatus: "purchase_cancelled" })).toBe(false);
    expect(isItemAssignedToDelegate(ctx, { delegateId: 7 })).toBe(false);
    const subject = { delegateId: 7, itemStatus: "pending", batchId: null, reviewedById: 7, delegateChangeRequestedAt: null };
    expect(canRequestPOItemDelegateChange(ctx, subject)).toBe(false);
    expect(canResolvePOItemDelegateChange(ctx, { ...subject, delegateChangeRequestedAt: "2026-12-07T00:00:00Z" })).toBe(false);
    expect(canPerformItemStatusAction("confirmDeliveryToWarehouse", ctx, "purchased")).toBe(false);
  });
  it("preserves the historical code and label without a permission or substitute role", () => {
    expect(APP_ROLE.CONSTRUCTION_PROCUREMENT_MANAGER).toBe(retired);
    expect(ROLE_LABELS[retired]).toBeTruthy(); expect(ROLE_PERMISSIONS[retired]).toEqual([]);
    for (const allowed of [canAccessYourWork, canAccessReturnsCenter, canExecuteAllTicketTeams, canReadTicketTeamExecution, canAssignTicketTeams, canRoleExecuteAllPmv2Teams, isMaintenanceManagerFamily, canCreateCatalogItem, canDeactivateCatalogItem, canRoleReadPurchaseCatalogStock]) expect(allowed(retired)).toBe(false);
    expect(canCreateCatalogItemFromPurchaseOrder(identity(retired))).toBe(false);
    expect(canApproveTicketTeamResult(retired, 7, 7, { responsibleDepartment: "maintenance_report_department_construction", ticketManagerId: 7, itemResponsibleDepartment: "maintenance_report_department_construction", itemResponsibleManagerId: 7 })).toBe(false);
    noWrites();
  });
  it.each(["/", "/tickets", "/tickets/1", "/purchase-orders/new", "/catalog", "/inventory", "/your-work", "/returns-center", "/scheduled-maintenance/my-tasks", "/maintenance-team-tickets"])("denies stale-role navigation to %s", path => {
    expect(canRoleAccessPath(retired, path)).toBe(false);
  });
  it.each(Object.values(APP_ROLE))("does not expose the deleted project pages to %s", role => {
    for (const path of ["/construction", "/construction/projects/1", "/construction/tickets", "/construction/reports"]) expect(canRoleAccessPath(role, path)).toBe(false);
  });
  it("keeps the unaffected account-creation matrix, excluding only the retired target/actor", () => {
    for (const role of Object.values(APP_ROLE)) {
      expect(canCreateUserRole("owner", role)).toBe(role !== retired);
      expect(canCreateUserRole("admin", role)).toBe(role !== retired);
      expect(canCreateUserRole("warehouse", role)).toBe(role === "technician");
      expect(canCreateUserRole(retired, role)).toBe(false);
    }
    expect(canRoleAccessPath("maintenance_manager", "/tickets")).toBe(true);
    expect(canRoleAccessPath("technician", "/scheduled-maintenance/my-tasks")).toBe(true);
    expect(canRoleAccessPath("warehouse", "/inventory")).toBe(true);
  });
});

describe("fresh account and existing-cookie request boundaries", () => {
  it("runs the actual SDK method against the current persisted role on every request", async () => {
    class SessionAuthenticationError extends Error {}
    let stored = identity("owner");
    const lookup = vi.fn(async () => stored);
    const authenticate = evaluate(method("server/_core/sdk.ts", "authenticateRequest"), { db: { getUserByOpenId: lookup }, COOKIE_NAME: "fixture", SessionAuthenticationError, isBusinessGuardedRole, assertConstructionRoleActive, Date, console });
    const sdk = { parseCookies: () => new Map([["fixture", "same-cookie"]]), verifySession: async () => ({ openId: "fixture-open" }) };
    await expect(authenticate.call(sdk, { headers: {} })).resolves.toMatchObject({ role: "owner" });
    stored = identity(retired);
    await expect(authenticate.call(sdk, { headers: {} })).rejects.toMatchObject({ code: "FORBIDDEN", message: CONSTRUCTION_ROLE_RETIRED_MESSAGE });
    stored = identity("warehouse"); // Only an explicit persisted reassignment restores access.
    await expect(authenticate.call(sdk, { headers: {} })).resolves.toMatchObject({ role: "warehouse" });
    expect(lookup).toHaveBeenCalledTimes(3); noWrites();
  });
  it("distinguishes role revocation from an infrastructure outage in actual context creation", async () => {
    f.authenticate.mockRejectedValueOnce(new RetiredConstructionRoleError());
    expect(await createContext({ req: {}, res: {} } as any)).toMatchObject({ user: null, authFailure: "retired_role" });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      f.authenticate.mockRejectedValueOnce(Error("fixture DB unavailable"));
      expect(await createContext({ req: {}, res: {} } as any)).toMatchObject({ user: null, authFailure: "dependency" });
    } finally { errorLog.mockRestore(); }
  });
  it.each([context(retired), context(retired, { user: identity("admin") }), context(null, { authFailure: "retired_role" })])("rejects every business read/write before its resolver for stale context %#", async ctx => {
    const caller = api.createCaller(ctx);
    await expect(caller.inventory.fixture()).rejects.toMatchObject({ code: "FORBIDDEN", message: CONSTRUCTION_ROLE_RETIRED_MESSAGE });
    await expect(caller.tickets.fixture()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.publicBusiness()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.auth.me()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled(); noWrites();
  });
  it("lets the revoked cookie log out and sign into an explicitly different active account", async () => {
    const caller = api.createCaller(context(null, { authFailure: "retired_role" }));
    await expect(caller.auth.logout()).resolves.toEqual({ success: true });
    expect(f.clearCookie).toHaveBeenCalledOnce();
    f.loginUser.mockResolvedValue(identity("owner"));
    await expect(caller.auth.login({ username: "other", password: "Fixture123" })).resolves.toMatchObject({ user: { role: "owner" } });
    expect(f.cookie).toHaveBeenCalledOnce(); expect(f.updateRole).not.toHaveBeenCalled();
  });
  it.each(["owner", "admin", "maintenance_manager", "warehouse", "operator"])("keeps an unrelated normal protected query usable for %s", async role => {
    const endpoint = router({ notifications: router({ unreadCount: protectedProcedure.query(() => 0) }) });
    await expect(endpoint.createCaller(context(role)).notifications.unreadCount()).resolves.toBe(0);
  });
  it.each(["owner", "admin", "maintenance_manager"])("does not reintroduce an accidental construction namespace for %s", async role => {
    await expect(api.createCaller(context(role)).construction.fixture()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(read).not.toHaveBeenCalled();
  });
});

describe("login and role assignment cannot regrant retirement", () => {
  it("returns a clear local-login rejection after password verification, before cookie/sign-in writes", async () => {
    await expect(api.createCaller(context(null)).auth.login({ username: "fixture", password: "Fixture123" })).rejects.toMatchObject({ code: "FORBIDDEN", message: CONSTRUCTION_ROLE_RETIRED_MESSAGE });
    expect(f.compare).toHaveBeenCalledOnce(); noWrites();
  });
  it("keeps wrong passwords generic", async () => {
    f.compare.mockResolvedValueOnce(false);
    await expect(api.createCaller(context(null)).auth.login({ username: "fixture", password: "wrong-pass" })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); noWrites();
  });
  it.each(["owner", "admin"])("prevents %s granting the retired role in create/update/updateRole before persistence", async role => {
    const caller = api.createCaller(context(role));
    await expect(caller.users.create({ username: "fixture2", password: "Fixture123", name: "اسم", role: retired })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.users.update({ id: 7, role: retired })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.users.updateRole({ userId: 7, role: retired })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.loginUser).not.toHaveBeenCalled(); expect(f.userById).not.toHaveBeenCalled(); expect(f.hash).not.toHaveBeenCalled(); noWrites();
  });
  it("allows an owner to explicitly choose a different role without deleting or inventing a user", async () => {
    await expect(api.createCaller(context("owner")).users.updateRole({ userId: 7, role: "technician" })).resolves.toEqual({ success: true });
    expect(f.updateRole).toHaveBeenCalledWith(7, "technician"); expect(f.saveUser).not.toHaveBeenCalled();
    expect(f.audit).toHaveBeenCalledWith(expect.objectContaining({ oldValues: { role: retired }, newValues: { role: "technician" } }));
  });
  it("rejects OAuth for the current retired identity before upsert or cookie issuance", async () => {
    let callback: any;
    registerOAuthRoutes({ get: (_path: string, handler: unknown) => { callback = handler; } } as any);
    const res: any = { status: vi.fn(() => res), json: vi.fn(), cookie: f.cookie, redirect: vi.fn() };
    await callback({ query: { code: "fixture-code", state: "fixture-state" } }, res);
    expect(res.status).toHaveBeenCalledWith(403); expect(res.json).toHaveBeenCalledWith({ error: CONSTRUCTION_ROLE_RETIRED_MESSAGE });
    expect(f.openUser).toHaveBeenCalledWith("fixture-open"); noWrites();
  });
});

describe("HTTP and historical media remain closed", () => {
  it.each(["/api/upload", "/api/export/tickets", "/api/export/inventory"])("does not grant a retired account %s", path => {
    expect(businessHttpAllowed(identity(retired), path.includes("upload") ? "POST" : "GET", path)).toBe(false);
  });
  it.each(["requireAuthMiddleware", "makeRequireExportRole"])("actual %s returns403 for revocation instead of transient503", async name => {
    const factory = evaluate(declaration("server/_core/index.ts", name), { sdk: { authenticateRequest: async () => { throw new RetiredConstructionRoleError(); } }, isRetiredConstructionRoleError, isSessionAuthenticationError: () => false, console });
    const middleware = name === "makeRequireExportRole" ? factory(new Set([retired])) : factory;
    const next = vi.fn(), json = vi.fn(), status = vi.fn(() => ({ json }));
    await middleware({ method: "GET", path: "/api/export/inventory" }, { status }, next);
    expect(status).toHaveBeenCalledWith(403); expect(json).toHaveBeenCalledWith({ error: CONSTRUCTION_ROLE_RETIRED_MESSAGE }); expect(next).not.toHaveBeenCalled();
  });
  it("rejects the retired identity before even loading a media reference", async () => {
    const port = { references: vi.fn(), authorize: vi.fn() };
    await expect(assertMediaAccess(identity(retired), "cmms/uploads/u-7/old.jpg", port)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(port.references).not.toHaveBeenCalled();
  });
  it.each(["warehouse", "accountant", "maintenance_manager", "senior_management"])("does not reactivate legacy project-file membership for %s", async role => {
    await expect(mediaAccessPort.authorize(identity(role), { kind: "construction", id: 10, parentId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it.each(["owner", "admin"])("preserves the existing private archive exception for %s", async role => {
    const port = { references: vi.fn(), authorize: vi.fn() };
    await expect(assertMediaAccess(identity(role), "cmms/uploads/u-7/archive.jpg", port)).resolves.toBe("cmms/uploads/u-7/archive.jpg");
    expect(port.references).not.toHaveBeenCalled();
  });
});
