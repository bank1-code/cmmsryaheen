import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachSystemUsageTracking, cleanUsagePath, cleanUsageTitle, systemUsageRequestHeaders, usageDocumentReference } from "../../client/src/lib/system-usage-tracker";

class Surface {
  listeners = new Map<string, Set<(event: any) => void>>();
  addEventListener(type: string, listener: any) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type)!.add(listener); }
  removeEventListener(type: string, listener: any) { this.listeners.get(type)?.delete(listener); }
  fire(type: string, target: any = null, isTrusted = true) { for (const listener of this.listeners.get(type) || []) listener({ type, target, isTrusted }); }
}
class Control {
  hidden = false;
  dialog: Control | null = null;
  title: Control | null = null;
  attrs: Record<string, string>;
  constructor(public tagName = "BUTTON", public textContent = "Save", attrs: Record<string, string> = {}) { this.attrs = { ...attrs }; }
  get type() { return this.attrs.type || "text"; }
  getAttribute(name: string) { return this.attrs[name] ?? null; }
  closest(selector: string): Control | null {
    if (selector.startsWith('[role="dialog"]')) return this.dialog;
    return this.tagName === "BUTTON" || this.tagName === "A" ? this : null;
  }
  querySelector() { return this.title; }
}
const scopes: Array<{ stop: () => void }> = [];
function fixture(send = vi.fn().mockResolvedValue({ enabled: true }), page: (path: string) => string = path => `Page ${path}`, unknownPage?: string) {
  const doc = Object.assign(new Surface(), { visibilityState: "visible", body: {}, dialogs: [] as Control[], heading: new Control("H1", "طلب PR-2026-300123"), querySelector() { return this.heading; }, querySelectorAll() { return this.dialogs; }, getElementById() { return null; } });
  let observer: { inspect: () => void; disconnected: boolean };
  class Observer { disconnected = false; constructor(public inspect: () => void) { observer = this; } observe() {} disconnect() { this.disconnected = true; } }
  const win = Object.assign(new Surface(), { navigator: { onLine: true }, setTimeout, clearTimeout, MutationObserver: Observer });
  let id = 0;
  const control = attachSystemUsageTracking({ document: doc as unknown as Document, window: win as unknown as Window, initialPath: "/purchase-orders/123?secret=not-recorded", uuid: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, send, captions: { page, unknownPage, search: "Search", filter: "Filter", button: "Button", dialog: "Dialog" } });
  scopes.push(control);
  return { doc, win, control, send, inspect: () => observer!.inspect(), observer: () => observer! };
}
const rows = (send: any): any[] => send.mock.calls.flatMap((call: any[]) => call[0].events);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T05:00:00.000Z")); });
afterEach(() => { for (const scope of scopes.splice(0)) scope.stop(); vi.useRealTimers(); });

describe("Intent-only system usage collector", () => {
  it("does not count login-mounted idle pages, automatic route changes, focus, visibility or time as actual use", async () => {
    const f = fixture();
    f.win.fire("focus"); f.doc.fire("visibilitychange"); f.win.fire("online");
    f.control.navigate("/inventory"); f.inspect();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(f.send).not.toHaveBeenCalled(); expect(systemUsageRequestHeaders()).toEqual({});
  });
  it("ignores synthetic interactions and password input", async () => {
    const f = fixture();
    f.doc.fire("click", new Control(), false);
    f.doc.fire("input", new Control("INPUT", "", { type: "password", placeholder: "Search" }));
    f.doc.fire("keydown", new Control("INPUT", "", { type: "password" }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.send).not.toHaveBeenCalled(); expect(systemUsageRequestHeaders()).toEqual({});
  });
  it("records a trusted first page and button interaction with metadata-only request intent", async () => {
    const f = fixture(); f.doc.fire("click", new Control("BUTTON", "حفظ الطلب"));
    expect(systemUsageRequestHeaders()).toEqual({ "x-system-usage-intent": "1", "x-system-usage-page": "/purchase-orders/123" });
    await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send).map(row => row.kind)).toEqual(["page", "interaction"]);
    expect(rows(f.send)[0]).toMatchObject({ path: "/purchase-orders/123", reference: "PR-2026-300123" });
    expect(JSON.stringify(rows(f.send))).not.toContain("secret");
    await vi.advanceTimersByTimeAsync(15_000); expect(systemUsageRequestHeaders()).toEqual({});
  });
  it("records a route reached by recent trusted navigation once; passive rerenders do not create events", async () => {
    const f = fixture(); f.doc.fire("click", new Control("A", "Inventory"));
    f.control.navigate("/inventory?token=not-recorded"); f.control.navigate("/inventory?tab=2");
    await vi.advanceTimersByTimeAsync(1000);
    expect(rows(f.send).filter(row => row.kind === "page").map(row => row.path)).toEqual(["/purchase-orders/123", "/inventory"]);
    await vi.advanceTimersByTimeAsync(6000); f.control.navigate("/tickets");
    await vi.advanceTimersByTimeAsync(1000);
    expect(rows(f.send).filter(row => row.path === "/tickets")).toHaveLength(0);
  });
  it("records a visible titled dialog once per real opening without copying its form contents", async () => {
    const f = fixture(), dialog = new Control("DIV", "sensitive form contents", { role: "dialog", "data-state": "open" });
    dialog.title = new Control("H2", "تسليم الأصل MT-2026-00795-01");
    f.doc.dialogs.push(dialog); f.inspect(); expect(f.send).not.toHaveBeenCalled();
    f.doc.fire("click", new Control()); f.inspect(); f.inspect();
    await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send).filter(row => row.kind === "dialog")).toEqual([expect.objectContaining({ title: "تسليم الأصل MT-2026-00795-01", reference: "MT-2026-00795-01" })]);
    dialog.attrs["data-state"] = "closed"; f.inspect(); dialog.attrs["data-state"] = "open"; f.inspect();
    await vi.advanceTimersByTimeAsync(600); expect(rows(f.send).filter(row => row.kind === "dialog")).toHaveLength(2);
    expect(JSON.stringify(rows(f.send))).not.toContain("sensitive");
  });
  it("debounces and throttles search without inspecting or storing input values", async () => {
    const f = fixture(), input = new Control("INPUT", "", { type: "search", "aria-label": "Search" });
    Object.defineProperty(input, "value", { get() { throw new Error("Field values must never be read"); } });
    f.doc.fire("input", input); f.doc.fire("input", input); f.doc.fire("input", input);
    await vi.advanceTimersByTimeAsync(1300);
    expect(rows(f.send).filter(row => row.title === "Search")).toHaveLength(1);
    f.doc.fire("input", input); await vi.advanceTimersByTimeAsync(1300);
    expect(rows(f.send).filter(row => row.title === "Search")).toHaveLength(1);
    f.doc.fire("change", new Control("SELECT")); await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send).some(row => row.title === "Filter")).toBe(true);
  });
  it("updates trusted keyboard intent without capturing keys or field contents", async () => {
    const f = fixture(), input = new Control("INPUT");
    Object.defineProperty(input, "value", { get() { throw new Error("No field reads"); } });
    f.doc.fire("keydown", input);
    await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send).map(row => row.kind)).toEqual(["page"]);
    expect(systemUsageRequestHeaders()["x-system-usage-intent"]).toBe("1");
  });
  it("drops pending events and intent when hidden or offline; returning online alone is not usage", async () => {
    const f = fixture(); f.doc.fire("click", new Control()); f.doc.visibilityState = "hidden"; f.doc.fire("visibilitychange");
    expect(systemUsageRequestHeaders()).toEqual({});
    await vi.advanceTimersByTimeAsync(1000); expect(f.send).not.toHaveBeenCalled();
    f.doc.visibilityState = "visible"; f.win.fire("online"); await vi.advanceTimersByTimeAsync(1000); expect(f.send).not.toHaveBeenCalled();
    f.doc.fire("click", new Control("BUTTON", "Approve")); f.win.navigator.onLine = false; f.win.fire("offline");
    await vi.advanceTimersByTimeAsync(1000); expect(f.send).not.toHaveBeenCalled(); expect(systemUsageRequestHeaders()).toEqual({});
  });
  it("clears the previous account's queue and headers on cleanup instead of replaying them for a new account", async () => {
    const old = fixture(); old.doc.fire("click", new Control()); old.control.stop(); expect(systemUsageRequestHeaders()).toEqual({});
    const next = fixture(); await vi.advanceTimersByTimeAsync(1000);
    expect(old.send).not.toHaveBeenCalled(); expect(next.send).not.toHaveBeenCalled();
    old.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(1000); expect(old.send).not.toHaveBeenCalled();
    next.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(1000); expect(next.send).toHaveBeenCalledTimes(1);
    expect(old.observer().disconnected).toBe(true);
  });
  it("never replays queued events after the 03:00 Riyadh session boundary", async () => {
    vi.setSystemTime(new Date("2026-12-01T23:59:59.800Z"));
    const f = fixture(); f.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(700);
    expect(f.send).not.toHaveBeenCalled(); expect(systemUsageRequestHeaders()).toEqual({});
    f.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(1000); expect(f.send).not.toHaveBeenCalled();
  });
  it("bounds batches and backlog and never sends automatic heartbeat activity", async () => {
    const f = fixture();
    for (let i = 0; i < 120; i++) f.doc.fire("click", new Control("BUTTON", `Action ${i}`));
    await vi.advanceTimersByTimeAsync(2500);
    expect(rows(f.send).length).toBeLessThanOrEqual(60);
    expect(f.send.mock.calls.every((call: any[]) => call[0].events.length <= 20)).toBe(true);
    expect(new Set(rows(f.send).map(row => row.eventId)).size).toBe(rows(f.send).length);
    const calls = f.send.mock.calls.length; await vi.advanceTimersByTimeAsync(60_000); expect(f.send).toHaveBeenCalledTimes(calls);
  });
  it("does not let an unavailable monitoring service affect business interaction or replay failed records", async () => {
    const send = vi.fn().mockRejectedValueOnce(Error("unavailable")).mockResolvedValue({ enabled: true }), f = fixture(send);
    f.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(30_000); expect(send).toHaveBeenCalledTimes(1);
    f.doc.fire("click", new Control("BUTTON", "New action")); await vi.advanceTimersByTimeAsync(1000); expect(send).toHaveBeenCalledTimes(2);
    const disabled = fixture(vi.fn().mockResolvedValue({ enabled: false })); disabled.doc.fire("click", new Control()); await vi.advanceTimersByTimeAsync(1000);
    disabled.doc.fire("click", new Control("BUTTON", "Another")); await vi.advanceTimersByTimeAsync(1000); expect(disabled.send).toHaveBeenCalledTimes(1);
  });
  it("recognizes a first trusted row/card click without copying card text or claiming a successful business action", async () => {
    const f = fixture();
    f.doc.fire("click", new Control("TR", "arbitrary card contents"));
    f.doc.heading.textContent = "بلاغ MT-2026-00795-01";
    f.control.navigate("/tickets/55");
    const dialog = new Control("DIV", "private dialog contents", { role: "dialog", "data-state": "open" });
    dialog.title = new Control("H2", "تفاصيل البلاغ MT-2026-00795-01"); f.doc.dialogs.push(dialog); f.inspect();
    await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send).some(row => row.kind === "page" && row.path === "/tickets/55")).toBe(true);
    expect(rows(f.send).filter(row => row.kind === "dialog")).toHaveLength(1);
    expect(rows(f.send).filter(row => row.kind === "interaction")).toHaveLength(0);
    expect(JSON.stringify(rows(f.send))).not.toMatch(/arbitrary|private/);
  });
  it("uses only the visible heading for an unmapped page name and never the query or page body", async () => {
    const f = fixture(undefined, () => "Unknown page", "Unknown page");
    f.control.navigate("/new-module?private=not-recorded");
    f.doc.heading.textContent = "إدارة الشاشة الجديدة";
    f.doc.fire("click", new Control("DIV", "private page body")); await vi.advanceTimersByTimeAsync(600);
    expect(rows(f.send)).toEqual([expect.objectContaining({ kind: "page", path: "/new-module", title: "إدارة الشاشة الجديدة" })]);
    expect(JSON.stringify(rows(f.send))).not.toMatch(/private|not-recorded/);
  });
  it("only accepts clean local pathnames and canonical document references", () => {
    expect(cleanUsagePath("/inventory?token=private#x")).toBe("/inventory");
    for (const value of ["https://example.com", "//foreign.example", "/a%2Fb", "/a<script>"]) expect(cleanUsagePath(value)).toBeNull();
    expect(cleanUsageTitle("  Dialog\n title ")).toBe("Dialog title"); expect(cleanUsageTitle("x".repeat(500))).toHaveLength(120);
    expect(usageDocumentReference("تسليم MT-2026-00795-01")).toBe("MT-2026-00795-01"); expect(usageDocumentReference("arbitrary form content")).toBeUndefined();
  });
});
