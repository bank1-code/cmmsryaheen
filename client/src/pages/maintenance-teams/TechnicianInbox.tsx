import { useLocation } from "wouter";
import { Bell } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useTranslation } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { ticketAlertPath } from "@shared/ticket-notifications";
import { TECHNICIAN_WORKSPACE_PATH } from "@shared/technician-policy";

export function TechnicianInbox({ open }: { open: boolean }) {
  const [, navigate] = useLocation();
  const { t, language } = useTranslation();
  const summary = trpc.notifications.summary.useQuery();
  const utils = trpc.useUtils();
  const refresh = () => utils.notifications.summary.invalidate();
  const read = trpc.notifications.markRead.useMutation({ onSuccess: refresh });
  const all = trpc.notifications.markAllRead.useMutation({
    onSuccess: refresh,
  });
  const copy = (ar: string, en: string, ur: string) =>
    language === "ar" ? ar : language === "ur" ? ur : en;
  const count = summary.data?.unreadCount ?? 0;
  return (
    <section className="mb-3">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="outline"
          aria-expanded={open}
          onClick={() =>
            navigate(
              TECHNICIAN_WORKSPACE_PATH + (open ? "" : "?notifications=1")
            )
          }
        >
          <Bell className="size-4" /> {t.nav.notifications} ({count})
        </Button>
        {open && count > 0 && (
          <Button
            variant="ghost"
            disabled={all.isPending}
            onClick={() => all.mutate()}
          >
            {copy(
              "تحديد الكل كمقروء",
              "Mark all as read",
              "سب کو پڑھا ہوا قرار دیں"
            )}
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-2 max-h-80 overflow-y-auto divide-y rounded-lg border bg-card">
          {summary.isLoading ? (
            <p className="p-3">{t.common.loading}</p>
          ) : summary.error ? (
            <Button variant="ghost" onClick={() => void summary.refetch()}>
              {copy("إعادة المحاولة", "Retry", "دوبارہ کوشش کریں")}
            </Button>
          ) : !summary.data?.items.length ? (
            <p className="p-3 text-sm text-muted-foreground">
              {copy("لا توجد إشعارات", "No notifications", "کوئی اطلاع نہیں")}
            </p>
          ) : (
            summary.data.items.map(n => (
              <button
                key={n.id}
                type="button"
                className={
                  "block w-full p-3 text-start text-sm hover:bg-muted " +
                  (!n.isRead ? "bg-primary/5" : "")
                }
                onClick={() => {
                  if (!n.isRead) read.mutate({ id: n.id });
                  if (n.relatedTicketId)
                    navigate(ticketAlertPath("technician", n.relatedTicketId));
                }}
              >
                <span className={n.isRead ? "" : "font-semibold text-primary"}>
                  {n.title}
                </span>
                <span className="block text-muted-foreground">{n.message}</span>
              </button>
            ))
          )}
        </div>
      )}
    </section>
  );
}
