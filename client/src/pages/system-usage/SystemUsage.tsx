import { useEffect, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { dailySessionDayKey } from "@shared/daily-session";
import { canAccessSystemUsage } from "@shared/system-usage";
import { systemUsageActionLabel, systemUsageCopy, systemUsageDate, systemUsageElapsed, systemUsageEventPageLabel } from "./copy";

export const canViewSystemUsage = canAccessSystemUsage;
export const systemUsageRecent = (at: string | null | undefined, now: number): boolean => {
  const time = at ? Date.parse(at) : NaN;
  return Number.isFinite(time) && time <= now && now - time < 5 * 60_000;
};

export default function SystemUsage() {
  const { authenticatedUser, loading: authLoading } = useAuth();
  const { language, dir, t } = useLanguage();
  const c = systemUsageCopy(language);
  const allowed = !authLoading && canViewSystemUsage(authenticatedUser);
  const [tab, setTab] = useState<"users" | "timeline">("users");
  const [day, setDay] = useState(() => dailySessionDayKey(Date.now()));
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [usersPage, setUsersPage] = useState(1);
  const [timelinePage, setTimelinePage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<{ id: number; name: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuerySearch(search.trim()); setUsersPage(1); setTimelinePage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [allowed]);
  const options = { staleTime: 0, gcTime: 0, refetchInterval: 15_000, refetchIntervalInBackground: false, refetchOnWindowFocus: false, refetchOnMount: "always" as const, placeholderData: () => undefined };
  const summary = trpc.systemUsage.summary.useQuery({ day, search: querySearch || undefined, page: usersPage, pageSize: 20 }, { ...options, enabled: allowed && tab === "users" });
  const timeline = trpc.systemUsage.timeline.useQuery({ day, userId: selectedUser?.id, search: querySearch || undefined, page: timelinePage, pageSize: 50 }, { ...options, enabled: allowed && tab === "timeline" });
  const query = tab === "users" ? summary : timeline;
  const data = query.data;
  const referenceNow = Math.max(now, data?.generatedAt ? new Date(data.generatedAt).getTime() : now);
  const page = tab === "users" ? usersPage : timelinePage;
  const pageSize = tab === "users" ? 20 : 50;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const changePage = (value: number) => tab === "users" ? setUsersPage(value) : setTimelinePage(value);
  const chooseUser = (id: number, name: string) => { setSelectedUser({ id, name }); setTimelinePage(1); setTab("timeline"); };
  const roles = t.roles as unknown as Record<string, string>;
  if (authLoading) return <main dir={dir} className="p-4"><p role="status">{c.loading}</p></main>;
  if (!allowed) return <main dir={dir} className="p-4"><p role="alert">{c.denied}</p></main>;
  return <main dir={dir} className="mx-auto max-w-[1500px] space-y-5 p-2 sm:p-4" data-system-usage-page="true">
    <header className="space-y-2 text-start"><h1 className="text-2xl font-bold">{c.title}</h1><p className="text-sm text-muted-foreground">{c.window}</p><p className="text-sm text-muted-foreground">{c.hint}</p></header>
    <div role="tablist" aria-label={c.title} className="flex flex-wrap gap-2 border-b pb-3">
      {(["users", "timeline"] as const).map(value => <button type="button" key={value} role="tab" aria-selected={tab === value} aria-controls="system-usage-panel" id={`system-usage-tab-${value}`} onClick={() => setTab(value)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{c[value]}</button>)}
    </div>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
      <label className="space-y-1 text-start"><span className="block text-sm font-medium">{c.day}</span><input aria-label={c.day} type="date" dir="ltr" value={day} max={dailySessionDayKey(referenceNow)} onChange={event => { if (!/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) return; setDay(event.target.value); setUsersPage(1); setTimelinePage(1); }} className="h-10 rounded-md border bg-background px-3 text-center" /></label>
      <label className="min-w-52 flex-1 space-y-1 text-start"><span className="block text-sm font-medium">{c.search}</span><input type="search" aria-label={c.search} value={search} placeholder={c.searchPlaceholder} onChange={event => setSearch(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-start" /></label>
      {tab === "timeline" && selectedUser && <div className="flex items-center gap-2 rounded-md border px-3 py-2"><span className="text-sm">{selectedUser.name}</span><button type="button" className="text-sm font-semibold text-primary underline" onClick={() => { setSelectedUser(null); setTimelinePage(1); }}>{c.clearUser}</button></div>}
    </div>
    <section id="system-usage-panel" role="tabpanel" aria-labelledby={`system-usage-tab-${tab}`}>
      {query.isLoading ? <p role="status" className="p-5 text-center">{c.loading}</p>
        : query.error ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-start text-red-800"><p>{c.error}</p><button type="button" className="mt-3 rounded-md border px-3 py-2 font-semibold" onClick={() => void query.refetch()}>{c.retry}</button></div>
        : data?.enabled === false ? <p role="status" className="rounded-lg border bg-muted/30 p-5 text-start">{c.setup}</p>
        : data && <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            {tab === "users" ? <table className="w-full min-w-[1050px] text-sm"><thead className="border-b bg-muted/40"><tr>
              {[c.number, c.user, c.firstLogin, c.firstActivity, c.lastAction, c.lastAt, c.elapsed, c.status].map((label, index) => <th key={label} className={`px-3 py-3 font-semibold ${[0, 2, 3, 5, 6].includes(index) ? "text-center" : "text-start"}`}>{label}</th>)}
            </tr></thead><tbody>{summary.data?.rows.length ? summary.data.rows.map((row, index) => {
              const recent = systemUsageRecent(row.lastActivityAt, referenceNow);
              const state = !row.firstLoginAt && !row.firstActivityAt ? c.notLoggedIn : !row.firstActivityAt ? c.noActivity : recent ? c.recent : c.notRecent;
              return <tr key={row.userId} className="border-b last:border-b-0 hover:bg-muted/30">
                <td className="px-3 py-4 text-center tabular-nums">{(usersPage - 1) * 20 + index + 1}</td>
                <td className="px-3 py-4 text-start"><button type="button" title={c.filterUser} className="font-semibold text-primary hover:underline" onClick={() => chooseUser(row.userId, row.name || row.username || String(row.userId))}>{row.name || row.username}</button><p className="mt-1 text-xs text-muted-foreground"><bdi>{row.username}</bdi></p>{roles[row.role] && <p className="mt-1 text-xs text-muted-foreground">{roles[row.role]}</p>}{row.isActive !== 1 && <p className="mt-1 text-xs text-muted-foreground">{c.disabledUser}</p>}</td>
                <td className="px-3 py-4 text-center"><time dir="ltr" className="inline-block whitespace-nowrap tabular-nums">{systemUsageDate(row.firstLoginAt)}</time></td>
                <td className="px-3 py-4 text-center"><time dir="ltr" className="inline-block whitespace-nowrap tabular-nums">{systemUsageDate(row.firstActivityAt)}</time></td>
                <td className="max-w-64 px-3 py-4 text-start">{row.lastEvent ? <><p>{systemUsageEventPageLabel(row.lastEvent, language)}</p><p className="mt-1 break-words text-xs text-muted-foreground">{systemUsageActionLabel(row.lastEvent, language)}</p>{row.lastEvent.reference && <p className="mt-1"><bdi dir="ltr">{row.lastEvent.reference}</bdi></p>}</> : "—"}</td>
                <td className="px-3 py-4 text-center"><time dir="ltr" className="inline-block whitespace-nowrap tabular-nums">{systemUsageDate(row.lastActivityAt)}</time></td>
                <td className="px-3 py-4 text-center">{systemUsageElapsed(row.lastActivityAt, referenceNow, language)}</td>
                <td className="px-3 py-4 text-start"><span className={`inline-block rounded-full px-2 py-1 text-xs ${recent ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}>{state}</span></td>
              </tr>;
            }) : <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">{c.empty}</td></tr>}</tbody></table>
            : <table className="w-full min-w-[1000px] text-sm"><thead className="border-b bg-muted/40"><tr>
              {[c.number, c.at, c.user, c.page, c.action, c.reference, c.source, c.result].map((label, index) => <th key={label} className={`px-3 py-3 font-semibold ${index < 2 || index === 7 ? "text-center" : "text-start"}`}>{label}</th>)}
            </tr></thead><tbody>{timeline.data?.rows.length ? timeline.data.rows.map((row, index) => <tr key={row.id} className="border-b last:border-b-0 hover:bg-muted/30">
              <td className="px-3 py-4 text-center tabular-nums">{(timelinePage - 1) * 50 + index + 1}</td>
              <td className="px-3 py-4 text-center"><time dir="ltr" className="inline-block whitespace-nowrap tabular-nums">{systemUsageDate(row.at)}</time></td>
              <td className="px-3 py-4 text-start"><button type="button" title={c.filterUser} className="font-semibold text-primary hover:underline" onClick={() => chooseUser(row.userId, row.name || row.username || String(row.userId))}>{row.name || row.username}</button><p className="mt-1 text-xs text-muted-foreground"><bdi>{row.username}</bdi></p></td>
              <td className="px-3 py-4 text-start">{systemUsageEventPageLabel(row, language)}</td>
              <td className="max-w-80 break-words px-3 py-4 text-start">{systemUsageActionLabel(row, language)}</td>
              <td className="px-3 py-4 text-start"><bdi dir="ltr">{row.reference || "—"}</bdi></td>
              <td className="px-3 py-4 text-start"><span className="rounded-md bg-muted px-2 py-1 text-xs">{row.source === "server" ? c.serverSource : c.clientSource}</span></td>
              <td className="px-3 py-4 text-center">{row.outcome === "success" ? c.succeeded : row.outcome === "failure" ? c.failed : row.outcome === "not_completed" ? c.notCompleted : c.noResult}</td>
            </tr>) : <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">{c.empty}</td></tr>}</tbody></table>}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"><p>{c.total}: <bdi>{total}</bdi></p><div className="flex items-center gap-3"><button type="button" className="rounded-md border px-3 py-2 disabled:opacity-40" disabled={page <= 1 || query.isFetching} onClick={() => changePage(page - 1)}>{c.previous}</button><span>{c.pageCount} <bdi dir="ltr">{page} / {pages}</bdi></span><button type="button" className="rounded-md border px-3 py-2 disabled:opacity-40" disabled={page >= pages || query.isFetching} onClick={() => changePage(page + 1)}>{c.next}</button></div></div>
        </>}
    </section>
  </main>;
}
