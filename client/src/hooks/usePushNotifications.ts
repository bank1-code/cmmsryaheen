import {
  browserPushIssue,
  enableDevicePush,
  preparePushWorker,
  subscriptionData,
  supportsWorkerPush,
  type PushIssue,
} from "@/lib/devicePush";

import { useState, useEffect, useRef, createContext, useContext } from "react";
import { trpc } from "@/lib/trpc";

// Hardcoded VAPID public key to ensure push notifications work even if env vars are missing during build
const VAPID_PUBLIC_KEY =
  "BIcXGPuv5r98Hmy94JZb44fjm4wL1sOIh6rpywqJUbblRmnDOTQ63A98JRpeacbedMr3cTq0J1iqBWaE7_1uVr8";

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

export const DevicePushContext = createContext<ReturnType<
  typeof usePushNotifications
> | null>(null);
export function useDevicePush() {
  const state = useContext(DevicePushContext);
  if (!state) throw new Error("Missing device push provider");
  return state;
}

export function usePushNotifications(enabled: boolean, accountId?: number) {
  const available =
    enabled &&
    !!accountId &&
    !/(?:^|; *)cmms_training=1(?:;|$)/.test(document.cookie);
  const [registration, setRegistration] =
    useState<ServiceWorkerRegistration | null>(null);
  const [issue, setIssue] = useState<PushIssue | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isLoading, setLoading] = useState(available);
  const [attempt, retry] = useState(0);
  const { mutateAsync: save } = trpc.push.subscribe.useMutation();
  const { mutateAsync: remove } = trpc.push.unsubscribe.useMutation();
  const busy = useRef(false);

  useEffect(() => {
    let active = true;
    setRegistration(null);
    setIsSubscribed(false);
    setIssue(null);
    if (!available) {
      setLoading(false);
      return;
    }
    const problem = browserPushIssue();
    if (problem) {
      setIssue(problem);
      setLoading(false);
      return;
    }
    async function sync() {
      setLoading(true);
      let step: PushIssue = "worker";
      try {
        const reg = await preparePushWorker();
        if (!active) return;
        if (!supportsWorkerPush(reg)) {
          setIssue(
            /iPhone|iPad|iPod/i.test(navigator.userAgent)
              ? "ios"
              : "unsupported"
          );
          return;
        }
        setRegistration(reg);
        if (Notification.permission === "denied") {
          setIssue("denied");
          return;
        }
        if (Notification.permission !== "granted") return;
        step = "subscription";
        const sub = await reg.pushManager.getSubscription();
        if (!active || !sub) return;
        const data = subscriptionData(sub);
        step = "save";
        await save(data);
        if (active) setIsSubscribed(true);
      } catch {
        if (active) setIssue(step);
      } finally {
        if (active) setLoading(false);
      }
    }
    const updated = (event: MessageEvent) => {
      if (event.data?.type === "PUSH_SUBSCRIPTION_CHANGED" && !busy.current)
        retry(n => n + 1);
    };
    navigator.serviceWorker.addEventListener("message", updated);
    void sync();
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener("message", updated);
    };
  }, [available, accountId, attempt, save]);

  async function toggle(): Promise<PushIssue | null> {
    if (!registration || !available || busy.current || isLoading) {
      if (issue === "worker") retry(n => n + 1);
      return issue ?? "worker";
    }
    setLoading(true);
    busy.current = true;
    try {
      if (isSubscribed) {
        const sub = await registration.pushManager.getSubscription();
        if (sub) {
          await remove({ endpoint: sub.endpoint });
          await sub.unsubscribe();
        }
        setIsSubscribed(false);
        setIssue(null);
        return null;
      }
      const error = await enableDevicePush(
        registration,
        urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        save
      );
      setIssue(error);
      setIsSubscribed(!error);
      return error;
    } catch {
      setIssue("subscription");
      return "subscription";
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  return {
    isSupported: !!registration && available,
    available,
    isLoading,
    isSubscribed,
    issue,
    toggle,
  };
}
