import { useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useTranslation } from "@/contexts/LanguageContext";
import { localizeApiError } from "@/i18n/apiError";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TECHNICIAN_WORKSPACE_PATH as workspace } from "@shared/technician-policy";

export function ItMemberTasks({ ticketId, taskId }: { ticketId?: number; taskId?: number }) {
  const { language, t } = useTranslation();
  const l = (ar: string, en: string, ur: string) => language === "ar" ? ar : language === "ur" ? ur : en;
  const [, navigate] = useLocation();
  const [page, setPage] = useState(1);
  const utils = trpc.useUtils();
  const query = trpc.tickets.myItTasks.useQuery({ page, ticketId, taskId }, {
    retry: false, refetchOnMount: "always", refetchInterval: 30000,
  });
  const open = (id: number) => navigate(workspace + "?itExecution=" + id);
  const start = trpc.tickets.promoteDepartmentTask.useMutation({
    onSuccess: result => {
      void utils.tickets.myItTasks.invalidate();
      open(result.ticketId);
    },
    onError: error => {
      toast.error(localizeApiError(error.message, language));
      void query.refetch();
    },
  });
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{l("المهام المسندة إليّ", "My assigned tasks", "میرے تفویض کردہ کام")}</CardTitle>
      {(ticketId || taskId) && <Button variant="outline" onClick={() => navigate(workspace)}>
        {l("كل مهامي", "All my tasks", "میرے تمام کام")}
      </Button>}
    </CardHeader>
    <CardContent className="space-y-3">
      {query.isLoading && <p>{t.common.loading}</p>}
      {query.error ? <Button variant="outline" onClick={() => void query.refetch()}>
        {l("تعذر تحميل المهام، أعد المحاولة", "Could not load tasks. Retry", "کام لوڈ نہیں ہوئے، دوبارہ کوشش کریں")}
      </Button> : query.data?.items.map(task => (
        <article key={task.taskId} className="space-y-2 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-mono" dir="ltr">{task.childNumber || "#" + task.taskId}</span>
            <span className="text-muted-foreground">{task.childId
              ? (t.ticketStatus as Record<string, string>)[task.status] || task.status
              : l("بانتظار البدء", "Ready to start", "شروع کرنے کے لیے تیار")}</span>
          </div>
          {task.title && <h3 className="font-semibold" dir="auto">{task.title}</h3>}
          <p className="whitespace-pre-wrap break-words text-sm" dir="auto">{task.description}</p>
          {task.childId
            ? <Button variant="outline" onClick={() => open(task.childId!)}>
                {l("فتح البلاغ الفرعي", "Open sub-ticket", "ذیلی ٹکٹ کھولیں")}
              </Button>
            : <Button disabled={start.isPending} onClick={() => start.mutate({ ticketId: task.ticketId, taskId: task.taskId })}>
                {t.workflow.ticket.startTaskCreateSubTicket}
              </Button>}
        </article>
      ))}
      {!query.error && query.data?.items.length === 0 &&
        <p>{l("لا توجد مهام مسندة إليك هنا.", "No tasks assigned to you here.", "یہاں آپ کو کوئی کام تفویض نہیں کیا گیا۔")}</p>}
      {(page > 1 || query.data?.more) && <div className="flex items-center gap-3">
        <Button variant="outline" disabled={page === 1 || query.isFetching} onClick={() => setPage(p => p - 1)}>{l("السابق", "Previous", "پچھلا")}</Button>
        <span>{page}</span>
        <Button variant="outline" disabled={!query.data?.more || query.isFetching} onClick={() => setPage(p => p + 1)}>{l("التالي", "Next", "اگلا")}</Button>
      </div>}
    </CardContent>
  </Card>;
}
