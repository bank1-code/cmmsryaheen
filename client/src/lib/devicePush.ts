// Web Push for iOS is exposed by the Home Screen app. Check the worker
// registration itself, not the presence of a constructor on window.
export type PushIssue =
  | "install"
  | "ios"
  | "unsupported"
  | "worker"
  | "denied"
  | "permission"
  | "subscription"
  | "save";
export function browserPushIssue(): PushIssue | null {
  const apple =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple) {
    const installed =
      (navigator as Navigator & { standalone?: boolean }).standalone ||
      window.matchMedia?.("(display-mode: standalone)").matches;
    if (!installed) return "install";
  }
  if (
    !window.isSecureContext ||
    !navigator.serviceWorker ||
    typeof window.Notification?.requestPermission !== "function"
  ) {
    return apple ? "ios" : "unsupported";
  }
  return null;
}

export function supportsWorkerPush(reg: ServiceWorkerRegistration) {
  return (
    typeof reg.pushManager?.getSubscription === "function" &&
    typeof reg.pushManager?.subscribe === "function" &&
    typeof reg.showNotification === "function"
  );
}

export async function preparePushWorker(): Promise<ServiceWorkerRegistration> {
  // The app normally registers on load. Recover if that attempt failed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const prepare = async () => {
      const container = navigator.serviceWorker;
      const existing = await container.getRegistration();
      if (!existing)
        await container.register("/sw.js", { updateViaCache: "none" });
      return container.ready;
    };
    return await Promise.race([
      prepare(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Worker unavailable")),
          15000
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export type DeviceSubscription = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
};
export function subscriptionData(sub: PushSubscription): DeviceSubscription {
  const { keys } = sub.toJSON();
  if (!sub.endpoint || !keys?.p256dh || !keys.auth)
    throw new Error("Incomplete subscription");
  return {
    endpoint: sub.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    userAgent: navigator.userAgent,
  };
}

// Called directly from a tap. Waiting for registration *before* the permission
// prompt can lose Safari's transient user activation.
export async function enableDevicePush(
  reg: ServiceWorkerRegistration,
  key: Uint8Array<ArrayBuffer>,
  persist: (data: DeviceSubscription) => Promise<unknown>
): Promise<PushIssue | null> {
  let stage: PushIssue = "permission";
  try {
    if (Notification.permission === "denied") return "denied";
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
    if (permission !== "granted")
      return permission === "denied" ? "denied" : "permission";
    stage = "subscription";
    // subscribe() reuses an active subscription for the same key. Never
    // discard working device credentials on a transient network failure.
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    const data = subscriptionData(sub);
    stage = "save";
    await persist(data);
    return null;
  } catch {
    return stage;
  }
}
