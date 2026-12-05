import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTRPCUntypedClient } from "@trpc/client";
import superjson from "superjson";
import { APP_ROLE, canRoleAccessPath } from "../../shared/roles";
import { canAccessSystemUsage, systemUsageRpcAllowed } from "../../shared/system-usage";
import { createReadTransport } from "../../client/src/lib/read-transport";
import { attachSystemUsageTracking, systemUsageRequestHeaders } from "../../client/src/lib/system-usage-tracker";
const f = vi.hoisted(() => ({ record: vi.fn(), summary: vi.fn(), timeline: vi.fn() }));
vi.mock("../services/system-usage", () => ({ recordSystemUsageEvents: f.record, readSystemUsageSummary: f.summary, readSystemUsageTimeline: f.timeline }));
vi.mock("../_core/db", () => ({}));
import { router, protectedProcedure, systemUsageRecordProcedure } from "../_core/trpc";
import { createSystemUsageRouter } from "../routers/system-usage.router";

const api = router({ systemUsage: createSystemUsageRouter({ record: f.record, summary: f.summary, timeline: f.timeline }) });
const actor = (role = "owner", isActive = 1): any => ({ id: 7, role, isActive, name: "Actual actor" });
const context = (actual: any = actor(), projected = false): any => ({ authenticatedUser: actual, user: projected && actual ? { ...actual, role: "admin" } : actual, req: { headers: {} }, res: {} });
const caller = (role = "owner", projected = false, isActive = 1) => api.createCaller(context(actor(role, isActive), projected)).systemUsage;
const recordInput = { events: [{ eventId: "550e8400-e29b-41d4-a716-446655440000", kind: "page" as const, path: "/inventory", title: "المستودع" }] };
const dayInput = { day: "2026-12-01" };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("SYSTEM_USAGE_TRACKING_ENABLED", "false");
  f.record.mockResolvedValue({ enabled: true, accepted: 1 });
  f.summary.mockResolvedValue({ enabled: true, rows: [], total: 0 });
  f.timeline.mockResolvedValue({ enabled: true, rows: [], total: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe("actual central usage capability integration", () => {
  it.each(Object.values(APP_ROLE))("lets active %s record metadata for its own authenticated account", async role => {
    await expect(caller(role, role === "observer").record(recordInput)).resolves.toEqual({ enabled: true, accepted: 1 });
    expect(f.record).toHaveBeenCalledWith(expect.objectContaining({ id: 7, role }), recordInput);
    expect(f.summary).not.toHaveBeenCalled(); expect(f.timeline).not.toHaveBeenCalled();
    await expect(caller(role).record({ ...recordInput, userId: 999 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.record).toHaveBeenCalledTimes(1);
  });
  it.each(["owner", "admin"])("allows report queries to actual %s only", async role => {
    await expect(caller(role).summary(dayInput)).resolves.toMatchObject({ rows: [] });
    await expect(caller(role).timeline({ ...dayInput, userId: 99 })).resolves.toMatchObject({ rows: [] });
    expect(f.summary.mock.calls[0][0]).toMatchObject({ role }); expect(f.timeline.mock.calls[0][0]).toMatchObject({ role });
  });
  it.each(Object.values(APP_ROLE).filter(role => !["owner", "admin"].includes(role)))("denies actual %s reports even with an admin display projection", async role => {
    for (const projected of [false, true]) {
      await expect(caller(role, projected).summary(dayInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(role, projected).timeline(dayInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(f.summary).not.toHaveBeenCalled(); expect(f.timeline).not.toHaveBeenCalled();
    expect(canRoleAccessPath(role, "/system-usage")).toBe(false);
    expect(canAccessSystemUsage(actor(role))).toBe(false);
  });
  it("denies anonymous/inactive recording without invoking the service", async () => {
    await expect(api.createCaller(context(null)).systemUsage.record(recordInput)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    for (const role of Object.values(APP_ROLE)) await expect(caller(role, false, 0).record(recordInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.record).not.toHaveBeenCalled();
    expect(canAccessSystemUsage(actor("owner", 0))).toBe(false);
  });
  it("keeps unknown and wrong-type namespace methods closed even for owner/admin", async () => {
    const reached = vi.fn(() => ({ private: "never" }));
    const future = router({ systemUsage: router({
      export: protectedProcedure.query(reached), summary: protectedProcedure.mutation(reached),
      record: protectedProcedure.query(reached), approve: protectedProcedure.mutation(reached),
    }) });
    for (const role of ["owner", "admin", "observer"]) {
      const call = future.createCaller(context(actor(role), role === "observer")).systemUsage;
      for (const name of ["export", "summary", "record", "approve"] as const) await expect(call[name]()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(reached).not.toHaveBeenCalled();
    expect(systemUsageRpcAllowed(actor("owner"), "mutation", "systemUsage.timeline")).toBe(false);
    expect(systemUsageRpcAllowed(actor("owner"), "query", "systemUsage.export")).toBe(false);
  });
  it("does not let the closed recorder procedure be aliased to another operation", async () => {
    const reached = vi.fn();
    const aliased = router({ other: systemUsageRecordProcedure.mutation(reached) });
    await expect(aliased.createCaller(context()).other()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(reached).not.toHaveBeenCalled();
  });
});

function operationHook(record: (...args: any[]) => any, enabled = true) {
  const source = ts.createSourceFile("trpc.ts", readFileSync("server/_core/trpc.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let initializer = "";
  const find = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(source) === "systemUsageOperation") initializer = node.initializer!.getText(source); ts.forEachChild(node, find); }; find(source);
  if (!initializer) throw Error("Missing actual usage operation middleware");
  const warn = vi.fn();
  const hook = vm.runInNewContext(ts.transpileModule(`(${initializer})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, {
    t: { middleware: (handler: any) => handler }, process: { env: { SYSTEM_USAGE_TRACKING_ENABLED: enabled ? "true" : "false" } },
    require: (path: string) => { if (path !== "../services/system-usage/recorder") throw Error("Unexpected dependency"); return { recordSystemUsageOperation: record }; }, console: { warn },
  });
  return { hook, warn };
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
function options(result: any, changes: any = {}) {
  return { ctx: { user: { ...actor(), passwordHash: "never-forward-password", token: "never-forward-token" }, req: { headers: { "x-system-usage-intent": "1", "x-system-usage-page": "/inventory" } } },
    type: "mutation", path: "inventory.save", next: async () => result,
    getRawInput: vi.fn(() => { throw Error("Monitoring must never inspect raw business input"); }), ...changes };
}

describe("actual central operation hook observes metadata without changing business results", () => {
  it.each([
    [{ ok: true, data: { success: true, privateBusinessData: "never-forward-result" } }, "success"],
    [{ ok: true, data: { success: false } }, "not_completed"],
    [{ ok: true, data: { confirmationRequired: true } }, "not_completed"],
    [{ ok: false, error: Error("secret SQL diagnostic") }, "failure"],
  ] as const)("records only the RPC/actor/page/outcome for %s", async (result, outcome) => {
    const record = vi.fn(), { hook } = operationHook(record), opts = options(result);
    expect(await hook(opts)).toBe(result); await flush();
    expect(opts.getRawInput).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith({ id: 7, role: "owner", isActive: 1 }, { rpcPath: "inventory.save", outcome, pagePath: "/inventory" });
    const metadata = JSON.stringify(record.mock.calls);
    for (const secret of ["passwordHash", "never-forward", "secret SQL", "privateBusinessData"]) expect(metadata).not.toContain(secret);
  });
  it.each(["query", "background", "anonymous", "disabled"])("does not record %s activity", async mode => {
    const record = vi.fn(), { hook } = operationHook(record, mode !== "disabled"), result = { ok: true, data: {} }, opts = options(result);
    if (mode === "query") opts.type = "query";
    if (mode === "background") opts.ctx.req.headers = {} as any;
    if (mode === "anonymous") opts.ctx.user = null as any;
    expect(await hook(opts)).toBe(result); await flush(); expect(record).not.toHaveBeenCalled(); expect(opts.getRawInput).not.toHaveBeenCalled();
  });
  it.each(["auth.login", "systemUsage.record", "notifications.markRead", "translation.translate", "push.subscribe", "ai.analyze", "image.generate", "llm.chat"])("excludes background/system namespace %s", async path => {
    const record = vi.fn(), { hook } = operationHook(record), result = { ok: true, data: {} };
    await hook(options(result, { path })); await flush(); expect(record).not.toHaveBeenCalled();
  });
  it("uses the actual identity rather than an admin display projection", async () => {
    const record = vi.fn(), { hook } = operationHook(record), opts = options({ ok: true, data: {} });
    opts.ctx.authenticatedUser = actor("observer") as any;
    await hook(opts); await flush(); expect(record.mock.calls[0][0]).toEqual({ id: 7, role: "observer", isActive: 1 });
  });
  it.each(["throws", "rejects", "pending"])("a recorder that %s cannot alter an existing result", async mode => {
    const record = vi.fn(() => { if (mode === "throws") throw Error("recorder failed"); if (mode === "rejects") return Promise.reject(Error("queue failed")); return new Promise(() => {}); });
    const { hook } = operationHook(record), result = { ok: true, data: { saved: true } };
    expect(await hook(options(result))).toBe(result); await flush(); expect(record).toHaveBeenCalledTimes(1);
  });
});

function trackingFixture() {
  let now = Date.parse("2026-12-01T09:00:00Z");
  const handlers = new Map<string, (event: any) => void>();
  const doc: any = { visibilityState: "visible", body: null, querySelector: () => null, querySelectorAll: () => [], addEventListener: (name: string, fn: any) => handlers.set(name, fn), removeEventListener: (name: string) => handlers.delete(name) };
  const win: any = { navigator: { onLine: true }, setTimeout, clearTimeout, addEventListener: () => {}, removeEventListener: () => {} };
  const tracker = attachSystemUsageTracking({ document: doc, window: win, initialPath: "/inventory?token=must-not-leak", send: async () => ({ enabled: true }), now: () => now, uuid: () => "550e8400-e29b-41d4-a716-446655440000", captions: { page: path => path, search: "Search", filter: "Filter", button: "Button", dialog: "Dialog" } });
  const control: any = { textContent: "Save", getAttribute: () => null, closest: (selector: string) => selector.startsWith("button") ? control : null };
  return { tracker, doc, win, gesture: () => handlers.get("click")!({ isTrusted: true, target: control }), advance: (ms: number) => { now += ms; } };
}
describe("transport integration preserves batching/cookies and limits usage intent", () => {
  it("adds recent trusted metadata to the same authenticated batched transport only while available", async () => {
    const f = trackingFixture();
    const calls: Array<{ url: string; credentials?: RequestCredentials; headers: Headers }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input)); calls.push({ url: url.toString(), credentials: init?.credentials, headers: new Headers(init?.headers) });
      const payload = { result: { data: superjson.serialize("ok") } };
      return new Response(JSON.stringify(url.searchParams.has("batch") ? url.pathname.split("/").pop()!.split(",").map(() => payload) : payload), { headers: { "content-type": "application/json" } });
    };
    const client = createTRPCUntypedClient({ links: [createReadTransport("https://fixture.test/trpc", fetcher)] });
    try {
      await client.query("automatic"); expect(calls[0].headers.has("x-system-usage-intent")).toBe(false);
      f.gesture(); expect(systemUsageRequestHeaders()).toEqual({ "x-system-usage-intent": "1", "x-system-usage-page": "/inventory" });
      await client.mutation("inventory.save", { private: "must-not-be-usage-metadata" });
      expect(calls[1].headers.get("x-system-usage-page")).toBe("/inventory"); expect(calls[1].headers.get("x-system-usage-intent")).toBe("1");
      expect(calls[1].url).toContain("batch=1");
      f.advance(15_001); await client.query("one"); expect(calls[2].headers.has("x-system-usage-intent")).toBe(false);
      f.gesture(); f.doc.visibilityState = "hidden"; expect(systemUsageRequestHeaders()).toEqual({});
      f.doc.visibilityState = "visible"; f.win.navigator.onLine = false; expect(systemUsageRequestHeaders()).toEqual({});
      f.win.navigator.onLine = true;
      await client.query("interactive", undefined, { context: { independentRead: true } });
      expect(calls.at(-1)!.url).not.toContain("batch=1");
      expect(calls.every(call => call.credentials === "include")).toBe(true);
    } finally { f.tracker.stop(); }
    expect(systemUsageRequestHeaders()).toEqual({});
  });
});

describe("application integration keeps reports private and global trackers single-mounted", () => {
  it("mounts the boundary and recorder once and binds page/sidebar access to the actual identity", () => {
    const app = ts.createSourceFile("App.tsx", readFileSync("client/src/App.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const mounted = new Map<string, number>();
    const walk = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node)) { const name = node.tagName.getText(app); mounted.set(name, (mounted.get(name) || 0) + 1); } ts.forEachChild(node, walk); }; walk(app);
    expect(mounted.get("DailySessionBoundary")).toBe(1); expect(mounted.get("SystemUsageTracker")).toBe(1);
    const page = readFileSync("client/src/pages/system-usage/SystemUsage.tsx", "utf8"), sidebar = readFileSync("client/src/components/layout/DashboardLayout.tsx", "utf8");
    expect(page).toContain("canViewSystemUsage(authenticatedUser)");
    expect(sidebar).toContain("canAccessSystemUsage(authenticatedUser)");
    expect(sidebar).toMatch(/path: SYSTEM_USAGE_PATH, roles: \["owner","admin"\]/);
    for (const role of Object.values(APP_ROLE)) expect(canRoleAccessPath(role, "/system-usage?tab=timeline")).toBe(["owner", "admin"].includes(role));
  });
});
