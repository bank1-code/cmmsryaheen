import { useState, useEffect, useCallback } from "react";
import { trpc } from "@/lib/trpc";

// Hardcoded VAPID public key to ensure push notifications work even if env vars are missing during build
const VAPID_PUBLIC_KEY = "BIcXGPuv5r98Hmy94JZb44fjm4wL1sOIh6rpywqJUbblRmnDOTQ63A98JRpeacbedMr3cTq0J1iqBWaE7_1uVr8";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

const pendingSync = new Map<string, Promise<unknown>>();
const pushStateEvent = "cmms-push-state";

export function usePushNotifications(enabled = true, accountId?: number) {
  const [permission, setPermission] = useState<PushPermission>("default");
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!VAPID_PUBLIC_KEY) {
      console.error("[Push] VAPID Public Key is missing from environment variables!");
    }
  }, []);

  const subscribeMut = trpc.push.subscribe.useMutation();
  const unsubscribeMut = trpc.push.unsubscribe.useMutation();

  const isSupported =
    enabled && !/(?:^|; *)cmms_training=1(?:;|$)/.test(document.cookie) &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    !!VAPID_PUBLIC_KEY;

  useEffect(() => {
    if (!isSupported) {
      setPermission("unsupported");
      return;
    }
    setPermission(Notification.permission as PushPermission);

    // Only the authenticated layout rebinds an existing opt-in on sign-in.
    // Other instances of the hook just reflect that device's state.
    let active = true;
    const onState = (event: Event) => {
      setIsSubscribed((event as CustomEvent<boolean>).detail);
      setPermission(Notification.permission);
    };
    window.addEventListener(pushStateEvent, onState);
    navigator.serviceWorker.ready.then(async reg => {
      const sub = await reg.pushManager.getSubscription();
      if (!active || !sub || Notification.permission !== "granted") return;
      if (accountId) {
        const keys = sub.toJSON().keys;
        if (!keys?.p256dh || !keys.auth) return;
        const key = accountId + ":" + sub.endpoint;
        let pending = pendingSync.get(key);
        if (!pending) {
          pending = subscribeMut.mutateAsync({
            endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: navigator.userAgent,
          }).finally(() => pendingSync.delete(key));
          pendingSync.set(key, pending);
        }
        await pending;
      }
      if (active) setIsSubscribed(true);
    }).catch(() => { if (active) setIsSubscribed(false); });

    // Listen for subscription change messages from service worker
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "PUSH_SUBSCRIPTION_CHANGED") {
        const sub = event.data.subscription;
        if (accountId && sub?.endpoint) {
          subscribeMut.mutate({
            endpoint: sub.endpoint,
            p256dh: sub.keys?.p256dh || "",
            auth: sub.keys?.auth || "",
            userAgent: navigator.userAgent,
          });
        }
      }
    };

    navigator.serviceWorker.addEventListener("message", handleMessage);
    return () => {
      active = false;
      window.removeEventListener(pushStateEvent, onState);
      navigator.serviceWorker.removeEventListener("message", handleMessage);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSupported, accountId]);

  const subscribe = useCallback(async () => {
    if (!isSupported) return false;
    setIsLoading(true);
    try {
      // Register service worker
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      // Request permission
      const perm = await Notification.requestPermission();
      setPermission(perm as PushPermission);
      if (perm !== "granted") return false;

      // Unsubscribe from any existing subscription first to avoid conflicts
      const existingSub = await reg.pushManager.getSubscription();
      if (existingSub) {
        await existingSub.unsubscribe();
      }

      // Subscribe to push
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });

      const subJson = sub.toJSON();
      await subscribeMut.mutateAsync({
        endpoint: subJson.endpoint!,
        p256dh: (subJson.keys as any)?.p256dh || "",
        auth: (subJson.keys as any)?.auth || "",
        userAgent: navigator.userAgent,
      });

      window.dispatchEvent(new CustomEvent(pushStateEvent, { detail: true }));
      return true;
    } catch (err) {
      console.error("[Push] Subscribe failed:", err);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [isSupported, subscribeMut]);

  const unsubscribe = useCallback(async () => {
    if (!isSupported) return;
    setIsLoading(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await unsubscribeMut.mutateAsync({ endpoint: sub.endpoint });
        await sub.unsubscribe();
        window.dispatchEvent(new CustomEvent(pushStateEvent, { detail: false }));
      }
    } catch (err) {
      console.error("[Push] Unsubscribe failed:", err);
    } finally {
      setIsLoading(false);
    }
  }, [isSupported, unsubscribeMut]);

  return { isSupported, permission, isSubscribed, isLoading, subscribe, unsubscribe };
}
