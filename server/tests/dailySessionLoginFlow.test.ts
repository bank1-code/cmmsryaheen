import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dailySessionLifetimeMs } from "../../shared/daily-session";
const evaluate = (expression: string, scope: any) => vm.runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText, scope);
const user = { id: 7, openId: "test-open-id", username: "test-user", name: "Test user", role: "warehouse", isActive: 1, passwordHash: "isolated-hash" };
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T23:50:00Z")); });
afterEach(() => vi.useRealTimers());

describe("production login cookie boundaries", () => {
  it("caps the local login JWT request and cookie at the same daily boundary", async () => {
    const source = ts.createSourceFile("auth.ts", readFileSync("server/routers/auth/auth.router.ts", "utf8"), ts.ScriptTarget.Latest, true);
    let expression = "";
    const walk = (node: ts.Node) => { if (ts.isPropertyAssignment(node) && node.name.getText(source) === "login") expression = node.initializer.getText(source); ts.forEachChild(node, walk); }; walk(source);
    const sign = vi.fn(async () => "isolated-token"), cookie = vi.fn(), update = vi.fn(), handlerPort: { handler?: any } = {};
    const procedure = { input: () => ({ mutation: (handler: any) => { handlerPort.handler = handler; return handler; } }) };
    evaluate(expression, { publicProcedure: procedure, z, bcrypt: { compare: async () => true }, db: { getUserByUsername: async () => user, updateLastSignedIn: update, getTwoFactorSecret: async () => null }, sdk: { createSessionToken: sign }, COOKIE_NAME: "session", getSessionCookieOptions: () => ({ httpOnly: true }), getTwoFactorEnforcementStatus: () => ({}), dailySessionLifetimeMs, process: { env: {} } });
    const result = await handlerPort.handler({ input: { username: "test-user", password: "test-password-only" }, ctx: { req: {}, res: { cookie } } });
    expect(result.success).toBe(true); expect(update).toHaveBeenCalledWith(user.openId);
    expect(sign).toHaveBeenCalledWith(user.openId, { name: user.name, expiresInMs: 600_000 });
    expect(cookie).toHaveBeenCalledWith("session", "isolated-token", { httpOnly: true, maxAge: 600_000 });
  });
  function oauth(tracking = false, lookup: () => any = async () => user) {
    const source = ts.createSourceFile("oauth.ts", readFileSync("server/_core/oauth.ts", "utf8"), ts.ScriptTarget.Latest, true);
    const register = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "registerOAuthRoutes")!;
    const getQueryParam = (req: any, key: string) => req.query[key];
    const sign = vi.fn(async () => "oauth-token"), cookie = vi.fn(), redirect = vi.fn(), status = vi.fn(() => ({ json: vi.fn() }));
    const routes: any[] = [];
    evaluate(register.getText(source).replace(/^export /, ""), {
      sdk: { exchangeCodeForToken: async () => ({}), getUserInfo: async () => ({ openId: user.openId, name: user.name }), createSessionToken: sign },
      db: { upsertUser: async () => {}, getUserByOpenId: lookup }, getQueryParam, COOKIE_NAME: "session", getSessionCookieOptions: () => ({ httpOnly: true }), dailySessionLifetimeMs, Date, console,
      process: { env: tracking ? { SYSTEM_USAGE_TRACKING_ENABLED: "true" } : {} },
    })({ get: (...args: any[]) => routes.push(args) });
    return { handler: routes[0][1], sign, cookie, redirect, status };
  }
  it("caps the OAuth JWT request and cookie and preserves its successful redirect", async () => {
    const f = oauth();
    await f.handler({ query: { code: "isolated-code", state: "isolated-state" } }, { cookie: f.cookie, redirect: f.redirect, status: f.status });
    expect(f.sign).toHaveBeenCalledWith(user.openId, { name: user.name, expiresInMs: 600_000 });
    expect(f.cookie).toHaveBeenCalledWith("session", "oauth-token", { httpOnly: true, maxAge: 600_000 });
    expect(f.redirect).toHaveBeenCalledWith(302, "/"); expect(f.status).not.toHaveBeenCalled();
  });
  it("does not wait for background usage lookup before redirecting a successful OAuth login", async () => {
    const f = oauth(true, () => new Promise(() => {}));
    await f.handler({ query: { code: "isolated-code", state: "isolated-state" } }, { cookie: f.cookie, redirect: f.redirect, status: f.status });
    expect(f.redirect).toHaveBeenCalledWith(302, "/"); expect(f.status).not.toHaveBeenCalled();
  });
});
