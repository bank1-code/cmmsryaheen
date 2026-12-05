import { useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { activeSystemUsageActor } from "@shared/system-usage";
import { attachSystemUsageTracking } from "@/lib/system-usage-tracker";
import { systemUsageCopy, systemUsagePageLabel } from "@/pages/system-usage/copy";

/** The only global usage listener. Its lifetime is tied to the actual authenticated account. */
export default function SystemUsageTracker() {
  const { authenticatedUser, loading } = useAuth();
  const { language } = useLanguage();
  const [location] = useLocation();
  const mutation = trpc.systemUsage.record.useMutation({ retry: false });
  const send = useRef(mutation.mutateAsync);
  send.current = mutation.mutateAsync;
  const listener = useRef<ReturnType<typeof attachSystemUsageTracking> | null>(null);
  const latestLocation = useRef(location);
  latestLocation.current = location;
  const actorId = authenticatedUser?.id;
  const actorRole = authenticatedUser?.role;
  const actorActive = authenticatedUser?.isActive;
  const signedInAt = authenticatedUser?.lastSignedIn == null ? null : new Date(authenticatedUser.lastSignedIn).getTime();
  useEffect(() => {
    if (loading || !activeSystemUsageActor(authenticatedUser) || typeof document === "undefined" || typeof window === "undefined") return;
    const copy = systemUsageCopy(language);
    const active = attachSystemUsageTracking({ document, window, initialPath: latestLocation.current,
      captions: { page: path => systemUsagePageLabel(path, language), search: copy.searchAction, filter: copy.filterAction, button: copy.buttonAction, dialog: copy.openDialog, unknownPage: copy.systemPage },
      send: input => send.current(input),
    });
    listener.current = active;
    return () => { active.stop(); if (listener.current === active) listener.current = null; };
    // Only identity/language changes restart listeners. Automatic auth/query refreshes are not activity.
  }, [loading, actorId, actorRole, actorActive, signedInAt, language]);
  useEffect(() => { listener.current?.navigate(location); }, [location]);
  return null;
}
