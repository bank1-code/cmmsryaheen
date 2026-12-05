import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ actor: null as any, language: "ar", cursor: 0, states: [] as any[], controls: [] as any[], queries: [] as any[], effects: [] as any[], enabled: true, loading: false, error: null as any, refetch: vi.fn() }));
vi.mock("react", async actual => ({ ...await actual<typeof import("react")>(), useState: (initial: any) => {
  const i = f.cursor++; if (!(i in f.states)) f.states[i] = typeof initial === "function" ? initial() : initial;
  return [f.states[i], (value: any) => { f.states[i] = typeof value === "function" ? value(f.states[i]) : value; }];
}, useEffect: (effect: any) => { f.effects.push(effect); } }));
vi.mock("../../client/src/_core/hooks/useAuth", () => ({ useAuth: () => ({ authenticatedUser: f.actor, user: { id: 1, role: "admin", isActive: 1 }, loading: false }) }));
vi.mock("../../client/src/contexts/LanguageContext", () => ({ useLanguage: () => ({ language: f.language, dir: f.language === "en" ? "ltr" : "rtl", t: { roles: { owner: "Owner", admin: "Admin", warehouse: "Warehouse" } } }) }));
const now = "2026-12-01T05:05:00.000Z";
vi.mock("../../client/src/lib/trpc", () => {
  const event = { id: 10, at: "2026-12-01T05:04:00.000Z", kind: "operation", source: "server", path: "/purchase-orders/7", title: null, reference: null, rpcPath: "purchaseOrders.confirmPurchase", outcome: "not_completed" };
  const useQuery = (name: string) => (input: any, options: any) => {
    f.queries.push({ name, input, options });
    return { data: { enabled: f.enabled, day: input.day, generatedAt: now, total: 100, page: input.page, pageSize: input.pageSize,
      rows: name === "summary" ? [{ userId: 7, name: "ماجد", username: "MAJED", role: "warehouse", isActive: 1, firstLoginAt: "2026-12-01T05:00:00.000Z", firstActivityAt: "2026-12-01T05:03:00.000Z", lastActivityAt: event.at, lastEvent: event }] : [{ ...event, userId: 7, name: "ماجد", username: "MAJED", role: "warehouse" }, { ...event, id: 11, kind: "dialog", source: "client", title: "تسليم الأصل MT-2026-00795-01", reference: "MT-2026-00795-01", rpcPath: null, outcome: null }] }, isLoading: f.loading, isFetching: false, error: f.error, refetch: f.refetch };
  };
  return { trpc: { systemUsage: { summary: { useQuery: useQuery("summary") }, timeline: { useQuery: useQuery("timeline") } } } };
});
import SystemUsage, { canViewSystemUsage, systemUsageRecent } from "../../client/src/pages/system-usage/SystemUsage";
import { systemUsageActionLabel, systemUsageCopy, systemUsageDate, systemUsageEventPageLabel } from "../../client/src/pages/system-usage/copy";
const text = (value: any): string => Array.isArray(value) ? value.map(text).join("") : React.isValidElement(value) ? text((value.props as any).children) : typeof value === "string" || typeof value === "number" ? String(value) : "";
const button = (label: string) => { const value = f.controls.find(control => control.type === "button" && text(control.children).trim() === label); expect(value, label).toBeTruthy(); return value; };
function render() {
  f.cursor = 0; f.controls = []; f.queries = []; f.effects = [];
  const tree = SystemUsage();
  const visit = (node: any) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!React.isValidElement(node)) return;
    const props = node.props as any;
    if (node.type === "button" || node.type === "input") f.controls.push({ ...props, type: node.type });
    visit(props.children);
  };
  visit(tree); return renderToStaticMarkup(tree);
}
beforeEach(() => { f.actor = { id: 1, role: "admin", isActive: 1 }; f.language = "ar"; f.states = []; f.enabled = true; f.loading = false; f.error = null; vi.clearAllMocks(); });
describe("System usage monitoring page", () => {
  it.each(["owner", "admin"])("allows the actual active %s and uses bounded automatic reads only", role => {
    f.actor.role = role; const html = render();
    expect(html).toContain("MAJED"); expect(html).toContain("2026-12-01-08:03");
    expect(f.queries.find(q => q.name === "summary").options).toMatchObject({ enabled: true, refetchInterval: 15000, refetchIntervalInBackground: false, gcTime: 0 });
    expect(f.queries.find(q => q.name === "timeline").options.enabled).toBe(false);
  });
  it.each(["observer", "warehouse", "technician", "senior_management", "delegate", "accountant", "it_manager"])("does not use an admin display projection to grant %s", role => {
    f.actor.role = role; const html = render(); expect(html).toContain(systemUsageCopy("ar").denied); expect(html).not.toContain("MAJED");
    expect(f.queries.every(q => q.options.enabled === false)).toBe(true);
  });
  it("denies missing and inactive actual identities", () => {
    f.actor.isActive = 0; expect(render()).toContain(systemUsageCopy("ar").denied);
    f.actor = null; expect(render()).toContain(systemUsageCopy("ar").denied);
    expect(canViewSystemUsage({ id: 1, role: "admin", isActive: 0 })).toBe(false);
  });
  it.each(["ar", "en", "ur"])("localizes headings and maintains direction in %s", language => {
    f.language = language; const html = render(); const copy = systemUsageCopy(language);
    expect(html).toContain(copy.title); expect(html).toContain(copy.firstActivity);
    expect(html).toContain(`dir="${language === "en" ? "ltr" : "rtl"}"`); expect(html).toContain('dir="ltr"');
    expect(html).toContain(copy.hint); expect(html).not.toContain("متأخر");
  });
  it("opens a user's timeline with separate interface/server evidence and no technical RPC names", () => {
    render(); button("ماجد").onClick(); const html = render(); const copy = systemUsageCopy("ar");
    expect(f.queries.find(q => q.name === "timeline")).toMatchObject({ input: { userId: 7, page: 1, pageSize: 50 }, options: { enabled: true } });
    expect(html).toContain(copy.serverSource); expect(html).toContain(copy.clientSource); expect(html).toContain(copy.notCompleted); expect(html).toContain("MT-2026-00795-01"); expect(html).not.toContain("purchaseOrders.confirmPurchase");
    button(copy.clearUser).onClick(); render(); expect(f.queries.find(q => q.name === "timeline").input.userId).toBeUndefined();
  });
  it("paginates on the server and resets pages after changing the date", () => {
    render(); button(systemUsageCopy("ar").next).onClick(); render(); expect(f.queries.find(q => q.name === "summary").input.page).toBe(2);
    f.controls.find(c => c.type === "input" && c["aria-label"] === systemUsageCopy("ar").day).onChange({ target: { value: "2026-11-30" } });
    render(); expect(f.queries.find(q => q.name === "summary").input).toMatchObject({ day: "2026-11-30", page: 1 });
  });
  it("shows explicit service setup and safe retry messages rather than SQL/errors or misleading no-use rows", () => {
    f.enabled = false; let html = render(); expect(html).toContain(systemUsageCopy("ar").setup); expect(html).not.toContain("MAJED");
    f.enabled = true; f.error = Error("SELECT secret database error"); html = render(); expect(html).toContain(systemUsageCopy("ar").error); expect(html).not.toContain("secret"); expect(html).not.toContain("MAJED");
    button(systemUsageCopy("ar").retry).onClick(); expect(f.refetch).toHaveBeenCalledTimes(1);
  });
  it("uses precise Riyadh dates, five-minute recent activity and accurate unknown/unsuccessful labels", () => {
    expect(systemUsageDate("2026-12-01T05:03:00.000Z")).toBe("2026-12-01-08:03"); expect(systemUsageDate(null)).toBe("—");
    expect(systemUsageRecent("2026-12-01T05:04:00.000Z", Date.parse(now))).toBe(true);
    expect(systemUsageRecent("2026-12-01T05:00:00.000Z", Date.parse(now))).toBe(false);
    expect(systemUsageActionLabel({ kind: "operation", rpcPath: "unknownModule.unknownMethod" }, "en")).toBe("System action");
    expect(systemUsageEventPageLabel({ kind: "page", path: "/unmapped-page", title: "عنوان الشاشة" }, "ar")).toBe("عنوان الشاشة");
    expect(systemUsageCopy("ar").notLoggedIn).toBe("لا يوجد دخول مسجل لهذه الفترة");
  });
});
