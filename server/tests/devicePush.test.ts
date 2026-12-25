import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  browserPushIssue,
  enableDevicePush,
  preparePushWorker,
  supportsWorkerPush,
} from "../../client/src/lib/devicePush";

const fake = vi.hoisted(() => ({
  savePushSubscription: vi.fn(),
  deletePushSubscription: vi.fn(),
}));
vi.mock("../_core/db", () => fake);
import { pushRouter } from "../routers/notifications/push.router";
import { router } from "../_core/trpc";

const key = new Uint8Array(65);
const requestPermission = vi.fn();
const subscribe = vi.fn();
const persist = vi.fn();
const registration = {
  pushManager: { subscribe, getSubscription: vi.fn() },
  showNotification: vi.fn(),
} as unknown as ServiceWorkerRegistration;
const endpoint = "https://web.push.apple.com/fixture";
const payload = {
  endpoint,
  auth: "dummy",
  p256dh: "dummy",
  userAgent: "iPhone",
};
function device(
  standalone = true,
  userAgent = "iPhone",
  permission = "default"
) {
  const notifications = { permission, requestPermission };
  vi.stubGlobal("window", {
    isSecureContext: true,
    Notification: notifications,
  });
  vi.stubGlobal("Notification", notifications);
  vi.stubGlobal("navigator", {
    userAgent,
    standalone,
    serviceWorker: {
      getRegistration: vi.fn(async () => registration),
      ready: Promise.resolve(registration),
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  device();
  requestPermission.mockResolvedValue("granted");
  subscribe.mockResolvedValue({
    endpoint,
    toJSON: () => ({ keys: { auth: "dummy", p256dh: "dummy" } }),
  });
  persist.mockResolvedValue({ success: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
describe("mobile notification capability and opt-in", () => {
  it("accepts a ready Home Screen registration without window.PushManager", async () => {
    expect("PushManager" in window).toBe(false);
    expect(browserPushIssue()).toBeNull();
    expect(supportsWorkerPush(await preparePushWorker())).toBe(true);
    const result = enableDevicePush(registration, key, persist);
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(subscribe).not.toHaveBeenCalled();
    await expect(result).resolves.toBeNull();
    expect(persist).toHaveBeenCalledWith(payload);
  });
  it("guides an iPhone browser tab to installation without prompting", () => {
    device(false);
    expect(browserPushIssue()).toBe("install");
    expect(requestPermission).not.toHaveBeenCalled();
  });
  it("recognizes display-mode even without the proprietary flag", () => {
    device(false);
    Object.assign(window, { matchMedia: () => ({ matches: true }) });
    expect(browserPushIssue()).toBeNull();
  });
  it("flags missing permission API on a Home Screen app", () => {
    Object.assign(window, { Notification: undefined });
    expect(browserPushIssue()).toBe("ios");
  });
  it("does not require installation on Android", () => {
    device(false, "Android");
    expect(browserPushIssue()).toBeNull();
  });
  it("requires a real registration with push and display methods", () => {
    expect(supportsWorkerPush({} as ServiceWorkerRegistration)).toBe(false);
    expect(
      supportsWorkerPush({
        ...registration,
        showNotification: undefined,
      } as unknown as ServiceWorkerRegistration)
    ).toBe(false);
  });
  it("times out a stalled service worker instead of leaving the bell disabled", async () => {
    vi.useFakeTimers();
    Object.assign(navigator.serviceWorker, { ready: new Promise(() => {}) });
    const check =
      expect(preparePushWorker()).rejects.toThrow("Worker unavailable");
    await vi.advanceTimersByTimeAsync(15001);
    await check;
  });
  it("does not call subscribe on a denied device", async () => {
    device(true, "iPhone", "denied");
    expect(await enableDevicePush(registration, key, persist)).toBe("denied");
    expect(subscribe).not.toHaveBeenCalled();
  });
  it("distinguishes cancellation from subscription failure", async () => {
    requestPermission.mockResolvedValue("default");
    expect(await enableDevicePush(registration, key, persist)).toBe(
      "permission"
    );
    device(true, "iPhone", "granted");
    subscribe.mockRejectedValue(new Error("offline"));
    expect(await enableDevicePush(registration, key, persist)).toBe(
      "subscription"
    );
    expect(persist).not.toHaveBeenCalled();
  });
  it("never reports success after storage failure", async () => {
    persist.mockRejectedValue(new Error("offline"));
    expect(await enableDevicePush(registration, key, persist)).toBe("save");
  });
  it("shows a notification on a cold worker without any open clients", async () => {
    const listeners: Record<string, Function> = {};
    const showNotification = vi.fn(async () => undefined);
    vm.runInNewContext(readFileSync("client/public/sw.js", "utf8"), {
      self: {
        addEventListener: (name: string, fn: Function) => {
          listeners[name] = fn;
        },
        registration: { showNotification },
      },
    });
    const waitUntil = vi.fn();
    listeners.push({
      data: {
        json: () => ({ title: "test", body: "example", url: "/tickets/42" }),
      },
      waitUntil,
    });
    expect(showNotification).toHaveBeenCalledWith(
      "test",
      expect.objectContaining({
        data: expect.objectContaining({ url: "/tickets/42" }),
      })
    );
    expect(waitUntil).toHaveBeenCalledOnce();
  });
});
const api = router({ push: pushRouter });
function caller() {
  const user = { id: 42, role: "admin", name: "device", isActive: 1 };
  return api.createCaller({
    user,
    authenticatedUser: user,
    req: { protocol: "https", headers: {} },
    res: {},
  } as any);
}
describe("device subscription persistence", () => {
  it("binds to the current account and rejects empty keys", async () => {
    vi.stubEnv("WEB_PUSH_ENABLED", "true");
    fake.savePushSubscription.mockResolvedValue(5);
    await expect(
      caller().push.subscribe({ ...payload, auth: "" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().push.subscribe(payload)).resolves.toEqual({
      success: true,
    });
    expect(fake.savePushSubscription).toHaveBeenCalledWith({
      ...payload,
      userId: 42,
    });
    expect(fake.savePushSubscription).toHaveBeenCalledOnce();
  });
  it("fails closed when the push server is disabled", async () => {
    vi.stubEnv("WEB_PUSH_ENABLED", "false");
    await expect(caller().push.subscribe(payload)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(fake.savePushSubscription).not.toHaveBeenCalled();
  });
  it("rejects unsaved subscriptions", async () => {
    vi.stubEnv("WEB_PUSH_ENABLED", "true");
    fake.savePushSubscription.mockResolvedValue(null);
    await expect(caller().push.subscribe(payload)).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
  });
});
