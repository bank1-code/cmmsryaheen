import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHED_ERR_MSG } from "../../shared/const";
const f = vi.hoisted(() => ({
  actor: { id: 7 } as any, refresh: vi.fn(), clear: vi.fn(), setData: vi.fn(), replace: vi.fn(), removeItem: vi.fn(),
  ref: null as any, deps: null as any, cleanup: null as any,
}));
vi.mock("react", () => ({
  useRef: (initial: any) => f.ref ??= { current: initial },
  useEffect: (effect: any, deps: any[]) => {
    if (!f.deps || deps.some((value, index) => !Object.is(value, f.deps[index]))) {
      f.cleanup?.(); f.deps = deps; f.cleanup = effect();
    }
  },
}));
vi.mock("../../client/src/_core/hooks/useAuth", () => ({ useAuth: () => ({ authenticatedUser: f.actor, refresh: f.refresh }) }));
vi.mock("@tanstack/react-query", () => { const client = { clear: f.clear }; return { useQueryClient: () => client }; });
vi.mock("../../client/src/lib/trpc", () => ({ trpc: { useUtils: () => ({ auth: { me: { setData: f.setData } } }) } }));
import DailySessionBoundary from "../../client/src/components/system/DailySessionBoundary";
let win: EventTarget & { location: any };
let doc: EventTarget & { visibilityState: string };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T23:59:59Z"));
  f.actor = { id: 7 }; f.refresh.mockReset().mockResolvedValue({ isSuccess: true, data: f.actor });
  f.clear.mockClear(); f.setData.mockClear(); f.replace.mockClear(); f.removeItem.mockClear(); f.ref = null; f.deps = null; f.cleanup = null;
  win = Object.assign(new EventTarget(), { location: { pathname: "/external-maintenance", search: "?workJob=1", replace: f.replace } });
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc); vi.stubGlobal("localStorage", { removeItem: f.removeItem });
});
afterEach(() => { f.cleanup?.(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const event = async (target: EventTarget, type: string) => { target.dispatchEvent(new Event(type)); await Promise.resolve(); await Promise.resolve(); };

describe("single daily session client boundary", () => {
  it("checks at 03:00 Riyadh and only clears data after successful anonymous server response", async () => {
    f.refresh.mockResolvedValue({ isSuccess: true, data: null });
    DailySessionBoundary();
    expect(f.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_025);
    expect(f.refresh).toHaveBeenCalledTimes(1); expect(f.clear).toHaveBeenCalledTimes(1);
    expect(f.setData).toHaveBeenCalledWith(undefined, null);
    expect(f.removeItem).toHaveBeenCalledWith("manus-runtime-user-info");
    expect(f.replace).toHaveBeenCalledWith("/login?returnUrl=%2Fexternal-maintenance%3FworkJob%3D1");
  });
  it("does not force logout merely because the browser clock reached the boundary", async () => {
    DailySessionBoundary(); await vi.advanceTimersByTimeAsync(1_025);
    expect(f.refresh).toHaveBeenCalledTimes(1); expect(f.clear).not.toHaveBeenCalled(); expect(f.replace).not.toHaveBeenCalled();
    f.refresh.mockResolvedValue({ isSuccess: true, data: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.clear).toHaveBeenCalledTimes(1);
  });
  it("rearms the next daily boundary after a fresh same-account login on another tab", async () => {
    f.refresh.mockResolvedValue({ isSuccess: true, data: { id: 7, lastSignedIn: new Date("2026-12-02T00:00:00.000Z") } });
    DailySessionBoundary(); await vi.advanceTimersByTimeAsync(1_025);
    expect(f.refresh).toHaveBeenCalledTimes(1); expect(f.clear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000); expect(f.refresh).toHaveBeenCalledTimes(1);
    f.refresh.mockResolvedValue({ isSuccess: true, data: null });
    await vi.advanceTimersByTimeAsync(86_400_000 - 60_000);
    expect(f.refresh).toHaveBeenCalledTimes(2); expect(f.clear).toHaveBeenCalledTimes(1);
  });

  it.each(["503", "network", "429"])("preserves session data on %s and retries instead of reporting logout", async kind => {
    f.refresh.mockResolvedValue({ isSuccess: false, error: kind === "network" ? Error("Failed to fetch") : { data: { code: kind === "503" ? "INTERNAL_SERVER_ERROR" : "TOO_MANY_REQUESTS" } } });
    DailySessionBoundary(); await vi.advanceTimersByTimeAsync(1_025);
    expect(f.clear).not.toHaveBeenCalled(); expect(f.replace).not.toHaveBeenCalled();
    f.refresh.mockResolvedValue({ isSuccess: true, data: null }); await vi.advanceTimersByTimeAsync(30_000);
    expect(f.clear).toHaveBeenCalledTimes(1);
  });
  it("recognizes only the canonical unauthorized response", async () => {
    f.refresh.mockResolvedValue({ isSuccess: false, error: { data: { code: "UNAUTHORIZED" }, message: "another action denied" } });
    DailySessionBoundary(); await event(win, "focus");
    expect(f.clear).not.toHaveBeenCalled();
    f.refresh.mockResolvedValue({ isSuccess: false, error: { data: { code: "UNAUTHORIZED" }, message: UNAUTHED_ERR_MSG } });
    vi.advanceTimersByTime(1_000); await event(win, "online");
    expect(f.clear).toHaveBeenCalledTimes(1);
  });
  it("checks suspended/PWA clients when they return to visibility or reconnect", async () => {
    DailySessionBoundary(); doc.visibilityState = "hidden"; await event(win, "focus");
    expect(f.refresh).not.toHaveBeenCalled();
    doc.visibilityState = "visible"; await event(doc, "visibilitychange"); expect(f.refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000); await event(win, "online"); expect(f.refresh).toHaveBeenCalledTimes(2);
  });
  it("deduplicates concurrent focus and connectivity checks", async () => {
    let complete!: (result: any) => void;
    f.refresh.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    DailySessionBoundary(); await event(win, "focus"); await event(win, "online"); expect(f.refresh).toHaveBeenCalledTimes(1);
    complete({ isSuccess: true, data: f.actor }); await Promise.resolve();
    expect(f.clear).not.toHaveBeenCalled();
  });
  it("does not reset the cutoff across rerenders with fresh refresh callback identities", async () => {
    DailySessionBoundary(); const oldCleanup = f.cleanup;
    vi.advanceTimersByTime(500);
    const refreshed = vi.fn().mockResolvedValue({ isSuccess: true, data: null }); f.refresh = refreshed;
    DailySessionBoundary(); expect(f.cleanup).toBe(oldCleanup);
    await vi.advanceTimersByTimeAsync(525);
    expect(refreshed).toHaveBeenCalledTimes(1); expect(f.clear).toHaveBeenCalledTimes(1);
  });
  it("cleans timers/listeners and ignores an expired result after unmount", async () => {
    let complete!: (result: any) => void; f.refresh.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    DailySessionBoundary(); await event(win, "focus"); f.cleanup(); f.cleanup = null;
    complete({ isSuccess: true, data: null }); await Promise.resolve(); await Promise.resolve();
    expect(f.clear).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(60_000); expect(f.refresh).toHaveBeenCalledTimes(1);
  });
  it("does not poll or install a logout timer for anonymous login screens", async () => {
    f.actor = null; DailySessionBoundary(); await vi.advanceTimersByTimeAsync(86_400_000); await event(win, "focus");
    expect(f.refresh).not.toHaveBeenCalled(); expect(f.clear).not.toHaveBeenCalled();
  });
});
