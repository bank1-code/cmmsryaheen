import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TICKET_CLOSED_STATUSES } from "../../shared/ticketUiRules";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";

// Actual UI declarations only; no app environment, RPC client or database modules are imported.
const path = "client/src/pages/reports/MaintenanceCycleReport.tsx";
const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = ast.statements.filter(ts.isFunctionDeclaration).map(node => node.getText(ast).replace(/^export (?:default )?/, "")).join("\n");
type TestTranslation = typeof ar | typeof en | typeof ur;
const state: { t: TestTranslation; expanded: boolean } = { t: ar, expanded: true };
const box = ({ children, variant: _variant, ...props }: any) => <div {...props}>{children}</div>;
const icons = Object.fromEntries(["Wrench", "Clock", "TrendingUp", "AlertTriangle", "CheckCircle2", "ChevronDown", "ChevronUp", "ExternalLink", "BarChart3", "Timer", "Hourglass", "RefreshCw", "Filter", "ArrowRight", "Calendar", "User", "MapPin", "Flame"].map(name => [name, () => <i data-icon={name} />]));
const ui = vm.runInNewContext(ts.transpileModule(`${declarations}\n({ TicketCard, TimelineBar, isMaintenanceTimelineEvent, maintenanceTimedPhases, maintenancePhaseOngoing, maintenanceTicketHours })`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, {
  React, TICKET_CLOSED_STATUSES, PHASE_COLORS: ["bg-first", "bg-second"], ...icons,
  Card: box, CardContent: box, CardHeader: box, CardTitle: box, Button: box, Input: box, Label: box, Skeleton: box,
  useState: () => [state.expanded, vi.fn()], useTranslatedField: () => ({ getField: (row: any, field: string) => row[field] }),
  useTranslation: () => ({ t: state.t }), useLocation: () => ["/reports/maintenance-cycle", vi.fn()], cn: (...parts: any[]) => parts.filter(Boolean).join(" "),
});
const phase = (patch: any = {}) => ({ fromStatus: "assigned", toStatus: "under_inspection", label: "الفحص", startAt: "2026-12-02T08:00:00.000Z", endAt: "2026-12-02T09:00:00.000Z", durationHours: 1, changedBy: "فني" , ...patch });
const ticket = (patch: any = {}) => ({ ticketId: 1, ticketNumber: "MT-TEST", title: "الأصل", status: "closed", isClosed: true,
  priority: "medium", category: "general", assignedTo: "فني", createdAt: "2026-12-02T07:00:00.000Z", closedAt: "2026-12-02T10:00:00.000Z", totalHours: 3, totalDays: 0.1, bottleneck: null,
  phases: [phase(), phase({ toStatus: "closed", label: "إغلاق", startAt: "2026-12-02T10:00:00.000Z", endAt: null, durationHours: null })], ...patch });
const render = (value: any) => renderToStaticMarkup(<ui.TicketCard ticket={value} />);
beforeEach(() => { state.t = ar; state.expanded = true; });

describe("Maintenance report closure events do not represent ongoing work", () => {
  it.each([ar, en, ur])("renders closure and requester confirmation as events without an ongoing duration in each language", translation => {
    state.t = translation;
    const value = ticket({ status: "requester_confirmed" });
    value.phases.push(phase({ toStatus: "requester_confirmed", label: "تأكيد", startAt: "2026-12-03T12:00:00.000Z", endAt: null, durationHours: null }));
    const html = render(value);
    expect(html).toContain(translation.ticketStatus.closed); expect(html).toContain(translation.ticketStatus.requester_confirmed);
    expect(html).not.toContain(translation.purchaseCycleReport.ongoing); expect(html).not.toContain('data-icon="Hourglass"');
    expect(html).toContain("—"); expect(html).not.toContain("requester_confirmed");
  });
  it("labels the final closedAt timestamp as closure and keeps confirmation at its own event timestamp", () => {
    const confirmationAt = "2026-12-03T12:00:00.000Z";
    const value = ticket({ status: "requester_confirmed" });
    value.phases.push(phase({ toStatus: "requester_confirmed", startAt: confirmationAt, endAt: null, durationHours: null }));
    const html = render(value);
    const finalLabel = '<span class="font-semibold text-sm text-green-600 dark:text-green-400">';
    const finalMarker = html.indexOf(finalLabel);
    expect(finalMarker).toBeGreaterThan(-1);
    const finalBlock = html.slice(finalMarker);
    expect(finalBlock).toContain(finalLabel + ar.ticketStatus.closed + "</span>");
    expect(finalBlock).toContain(new Date(value.closedAt).toLocaleString("ar-SA"));
    expect(finalBlock).not.toContain(ar.ticketStatus.requester_confirmed);
    expect(finalBlock).not.toContain(new Date(confirmationAt).toLocaleString("ar-SA"));
    expect(html.slice(0, finalMarker)).toContain(ar.ticketStatus.requester_confirmed);
    expect(html.slice(0, finalMarker)).toContain(new Date(confirmationAt).toLocaleString("ar-SA"));
  });
  it.each([ar, en, ur])("retains the real final open phase's ongoing label in each language", translation => {
    state.t = translation;
    const value = ticket({ status: "in_progress", isClosed: false, closedAt: null, phases: [phase(), phase({ toStatus: "in_progress", label: "التنفيذ", startAt: "2026-12-02T09:00:00.000Z", endAt: null, durationHours: null })] });
    const html = render(value);
    expect(html).toContain(translation.purchaseCycleReport.ongoing); expect(html.match(/data-icon="Hourglass"/g)).toHaveLength(1);
  });
  it("does not label post-closure rows as ongoing even if the history status is an ordinary work status", () => {
    const value = ticket(); value.phases.push(phase({ toStatus: "in_progress", label: "حدث بعد الإغلاق", startAt: "2026-12-03T10:00:00.000Z", endAt: null, durationHours: null }));
    const html = render(value);
    expect(html).toContain("حدث بعد الإغلاق"); expect(html).not.toContain('data-icon="Hourglass"'); expect(html).not.toContain(ar.purchaseCycleReport.ongoing);
  });
  it("excludes closure, confirmation and post-closure legacy durations from both timeline calculations", () => {
    const value = ticket({ phases: [phase(), phase({ toStatus: "closed", label: "إغلاق قديم", durationHours: 999 }), phase({ toStatus: "requester_confirmed", label: "تأكيد قديم", durationHours: 888 }), phase({ toStatus: "in_progress", label: "حدث لاحق", startAt: "2026-12-03T10:00:00.000Z", durationHours: 777 })] });
    expect(ui.maintenanceTimedPhases(value.phases, value.closedAt)).toEqual([value.phases[0]]);
    const chart = renderToStaticMarkup(<ui.TimelineBar phases={value.phases} totalHours={value.totalHours} closedAt={value.closedAt} />);
    expect(chart).toContain("الفحص"); for (const caption of ["إغلاق قديم", "تأكيد قديم", "حدث لاحق"]) expect(chart).not.toContain(caption);
    const expanded = render(value); expect(expanded).not.toContain("999"); expect(expanded).not.toContain("888"); expect(expanded).not.toContain("777");
    state.expanded = false; const mini = render(value); expect(mini).not.toContain("إغلاق قديم"); expect(mini).not.toContain("تأكيد قديم"); expect(mini).not.toContain("حدث لاحق");
  });
  it("keeps unmeasured earlier phases or ended invalid durations neutral instead of claiming they are ongoing", () => {
    const value = ticket({ status: "in_progress", isClosed: false, closedAt: null, phases: [phase({ endAt: null, durationHours: null }), phase({ toStatus: "in_progress", endAt: "2026-12-02T09:00:00.000Z", durationHours: null })] });
    expect(ui.maintenancePhaseOngoing(value.phases[0], value, 0)).toBe(false);
    expect(ui.maintenancePhaseOngoing(value.phases[1], value, 1)).toBe(false);
    expect(render(value)).not.toContain('data-icon="Hourglass"');
  });
  it.each(["closed", "requester_confirmed"])("shows an unknown total for %s without closedAt, never the legacy clock-to-now fallback", status => {
    const value = ticket({ status, closedAt: null, totalHours: 9999, totalDays: 416.6 });
    expect(ui.maintenanceTicketHours(value)).toBeNull();
    const html = render(value); expect(html).not.toContain("9999"); expect(html).not.toContain("416.6"); expect(html).not.toContain('data-icon="Hourglass"'); expect(html).toContain("—");
  });
  it("preserves valid total hours, open elapsed hours and normal timed phase bars", () => {
    expect(ui.maintenanceTicketHours(ticket())).toBe(3);
    expect(ui.maintenanceTicketHours(ticket({ status: "in_progress", isClosed: false, closedAt: null, totalHours: 12 }))).toBe(12);
    expect(ui.maintenanceTimedPhases([phase({ durationHours: 0 }), phase({ durationHours: 1 }), phase({ durationHours: null })], null)).toEqual([phase({ durationHours: 1 })]);
  });
});
