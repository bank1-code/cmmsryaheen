import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeJwt, SignJWT } from "jose";
import { dailySessionCutoffMs, nextDailySessionCutoffMs, dailySessionDayKey, dailySessionWindow, dailySessionLifetimeMs, isCurrentDailySession } from "../../shared/daily-session";

const f = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("../_core/env", () => ({ ENV: { cookieSecret: "isolated-daily-session-secret-only-for-tests", appId: "isolated", oAuthServerUrl: "https://invalid.example" } }));
vi.mock("../_core/db", () => ({ getUserByOpenId: f.lookup }));
import { sdk, SessionAuthenticationError } from "../_core/sdk";
const secret = new TextEncoder().encode("isolated-daily-session-secret-only-for-tests");
const user = { id: 7, openId: "user-7", name: "User 7", role: "warehouse", isActive: 1 };
const request = (token: string): any => ({ headers: { cookie: `app_session_id=${token}` } });
const token = (openId = user.openId, expiresInMs?: number) => sdk.createSessionToken(openId, { name: "User", ...(expiresInMs === undefined ? {} : { expiresInMs }) });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T08:00:00Z")); f.lookup.mockReset().mockResolvedValue(user); });
afterEach(() => vi.useRealTimers());

describe("03:00 Riyadh daily session policy", () => {
  it.each([
    ["2026-12-01T23:59:59.999Z", "2026-12-01", "2026-12-02T00:00:00.000Z"],
    ["2026-12-02T00:00:00.000Z", "2026-12-02", "2026-12-03T00:00:00.000Z"],
    ["2026-12-31T23:59:59.000Z", "2026-12-31", "2027-01-01T00:00:00.000Z"],
    ["2028-02-28T23:59:59.000Z", "2028-02-28", "2028-02-29T00:00:00.000Z"],
  ])("uses the same cutoff independent of the host timezone at %s", (now, day, next) => {
    const ms = Date.parse(now);
    expect(dailySessionDayKey(ms)).toBe(day);
    expect(new Date(nextDailySessionCutoffMs(ms)).toISOString()).toBe(next);
    expect(dailySessionWindow(day)).toEqual({ startMs: dailySessionCutoffMs(ms), endMs: Date.parse(next) });
  });
  it.each(["2026-02-29", "2026-13-01", "2026-12-32", "2026-2-01", "2026-01-01T00:00:00Z", "invalid"])("rejects malformed or impossible workday %s", day => {
    expect(() => dailySessionWindow(day)).toThrow(RangeError);
  });
  it("caps requested lifetime and rejects invalid durations", () => {
    const now = Date.parse("2026-12-01T23:59:59.500Z");
    expect(dailySessionLifetimeMs(now, 86_400_000)).toBe(500);
    expect(dailySessionLifetimeMs(now, 200)).toBe(200);
    for (const requested of [0, -1, NaN, Infinity]) expect(() => dailySessionLifetimeMs(now, requested)).toThrow(RangeError);
    expect(() => dailySessionCutoffMs(NaN)).toThrow(RangeError);
  });
  it("requires a fresh issued-at and a bounded expiration", () => {
    const now = Date.now(), start = dailySessionCutoffMs(now) / 1000, end = nextDailySessionCutoffMs(now) / 1000;
    expect(isCurrentDailySession(start, end, now)).toBe(true);
    for (const [iat, exp] of [[undefined, end], [start - 1, end], [start, end + 1], [start, Math.floor(now / 1000)], [Math.floor(now / 1000) + 1, end], [String(start), end]]) expect(isCurrentDailySession(iat, exp, now)).toBe(false);
  });
});

describe("production SDK daily token boundary", () => {
  it("revokes a still-valid signed cookie as soon as its persisted role is retired without changing its user", async () => {
    const value = await token();
    await expect(sdk.authenticateRequest(request(value))).resolves.toEqual(user);
    f.lookup.mockResolvedValue({ ...user, role: "construction_procurement_manager" });
    await expect(sdk.authenticateRequest(request(value))).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("أُلغي دور") });
    f.lookup.mockResolvedValue({ ...user, role: "technician" });
    await expect(sdk.authenticateRequest(request(value))).resolves.toMatchObject({ id: user.id, role: "technician" });
    expect(f.lookup).toHaveBeenCalledTimes(3);
  });
  it("issues a real signed token with iat and next-cutoff exp even when callers request one year", async () => {
    const value = await token();
    const payload = decodeJwt(value);
    expect(payload.iat).toBe(Math.floor(Date.now() / 1000));
    expect(payload.exp).toBe(nextDailySessionCutoffMs() / 1000);
    await expect(sdk.verifySession(value)).resolves.toMatchObject({ openId: user.openId });
    expect(f.lookup).not.toHaveBeenCalled();
  });
  it("preserves a caller's shorter lifetime", async () => {
    const value = await token(user.openId, 5_000);
    expect(decodeJwt(value).exp).toBe(Date.now() / 1000 + 5);
    vi.advanceTimersByTime(5_000);
    await expect(sdk.verifySession(value)).resolves.toBeNull();
  });
  it("invalidates tokens from multiple devices exactly at the boundary and admits a fresh login immediately", async () => {
    vi.setSystemTime(new Date("2026-12-01T23:59:59.000Z"));
    const devices = await Promise.all([token(), token("other-device-user"), token("third-device-user")]);
    for (const value of devices) expect(await sdk.verifySession(value)).not.toBeNull();
    vi.setSystemTime(new Date("2026-12-02T00:00:00.000Z"));
    for (const value of devices) await expect(sdk.verifySession(value)).resolves.toBeNull();
    const fresh = await token();
    await expect(sdk.authenticateRequest(request(fresh))).resolves.toEqual(user);
    expect(decodeJwt(fresh).exp).toBe(Date.parse("2026-12-03T00:00:00Z") / 1000);
  });
  it.each(["owner", "admin", "warehouse", "technician", "delegate", "gate_security", "observer"])("does not exempt %s sessions from daily expiry", async role => {
    vi.setSystemTime(new Date("2026-12-01T23:59:59Z"));
    f.lookup.mockResolvedValue({ ...user, role });
    const value = await token();
    await expect(sdk.authenticateRequest(request(value))).resolves.toMatchObject({ role });
    f.lookup.mockClear();
    vi.setSystemTime(new Date("2026-12-02T00:00:00Z"));
    await expect(sdk.authenticateRequest(request(value))).rejects.toBeInstanceOf(SessionAuthenticationError);
    expect(f.lookup).not.toHaveBeenCalled();
  });
  it("requires one re-login for legacy tokens without iat and refuses tokens that bypass the daily expiration", async () => {
    const payload = { openId: user.openId, appId: "isolated", name: "User" };
    const legacy = await new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).setExpirationTime(nextDailySessionCutoffMs() / 1000).sign(secret);
    const long = await new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1y").sign(secret);
    await expect(sdk.verifySession(legacy)).resolves.toBeNull();
    await expect(sdk.verifySession(long)).resolves.toBeNull();
  });
  it("keeps bad signatures and missing cookies denied", async () => {
    const forged = await new SignJWT({ openId: user.openId, appId: "isolated", name: "User" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode("another-isolated-secret"));
    await expect(sdk.verifySession(forged)).resolves.toBeNull();
    await expect(sdk.verifySession(null)).resolves.toBeNull();
  });
});
