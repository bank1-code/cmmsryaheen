import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { getLoginUrlWithReturn } from "@/const";
import { UNAUTHED_ERR_MSG } from "@shared/const";
import { nextDailySessionCutoffMs } from "@shared/daily-session";

/** Mount once below the tRPC/QueryClient providers. Server verification remains authoritative. */
export default function DailySessionBoundary() {
  const { authenticatedUser, refresh } = useAuth();
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();
  const actorId = authenticatedUser?.id;
  const latest = useRef({ refresh, utils });
  latest.current = { refresh, utils };

  useEffect(() => {
    if (!actorId || typeof window === "undefined") return;
    let disposed = false;
    let expired = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout>;
    let lastEventCheck = 0;
    let deadline = nextDailySessionCutoffMs();
    const canonicalUnauthorized = (error: unknown) => {
      const value = error as { data?: { code?: string }; message?: string } | null;
      return value?.data?.code === "UNAUTHORIZED" && value.message === UNAUTHED_ERR_MSG;
    };
    const endConfirmedSession = () => {
      if (disposed || expired) return;
      expired = true;
      queryClient.clear();
      latest.current.utils.auth.me.setData(undefined, null);
      try { localStorage.removeItem("manus-runtime-user-info"); } catch { /* Storage can be unavailable in a browser sandbox. */ }
      window.location.replace(getLoginUrlWithReturn(window.location.pathname + window.location.search));
    };
    const check = async () => {
      if (disposed || expired || checking) return;
      checking = true;
      try {
        const result = await latest.current.refresh();
        if (disposed) return;
        if ((result.isSuccess && result.data === null) || canonicalUnauthorized(result.error)) endConfirmedSession();
        else if (result.isSuccess && result.data) {
          // A fresh sign-in on another tab differs from an ahead-of-server browser clock.
          const signedInAt = new Date(result.data.lastSignedIn).getTime();
          if (signedInAt >= deadline) deadline = nextDailySessionCutoffMs(signedInAt);
        }
      } catch (error) {
        if (canonicalUnauthorized(error)) endConfirmedSession();
        // Network/503 failures retain the existing session recovery behavior.
      } finally { checking = false; }
    };
    const arm = () => {
      timer = setTimeout(async () => {
        await check();
        if (!disposed && !expired) arm();
      }, Math.max(25, Date.now() < deadline ? deadline - Date.now() + 25 : 30_000));
    };
    const checkOnReturn = () => {
      if (document.visibilityState === "hidden" || Date.now() - lastEventCheck < 1_000) return;
      lastEventCheck = Date.now();
      void check();
    };
    arm();
    window.addEventListener("focus", checkOnReturn);
    window.addEventListener("online", checkOnReturn);
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", checkOnReturn);
      window.removeEventListener("online", checkOnReturn);
      document.removeEventListener("visibilitychange", checkOnReturn);
    };
  }, [actorId, queryClient]);

  return null;
}
