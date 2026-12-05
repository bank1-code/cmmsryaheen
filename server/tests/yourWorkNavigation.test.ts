import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate as browserNavigate } from "wouter/use-browser-location";
import { goBackOrFallback } from "../../client/src/lib/backStack";
import { YOUR_WORK_PATH } from "../../shared/your-work";
import { YOUR_WORK_TAB_STATE, YOUR_WORK_ORIGIN_STATE, readYourWorkTab, createYourWorkOrigin, readYourWorkOrigin, openYourWorkTransaction, returnToYourWork } from "../../client/src/lib/your-work-navigation";
const actor = { id: 21, role: "warehouse", isActive: 1 };
const nonce = "550e8400-e29b-41d4-a716-446655440000";
const targets = [
  "/purchase-orders/123?itemId=456&action=review#item-456",
  "/delegate-pricing-bundles?approval=4&stage=management",
  "/purchase-packages/12?submissionId=3",
  "/tickets/9?workDepartment=2&workTask=8",
  "/maintenance-team-tickets?teamExecution=7",
  "/external-maintenance?workJob=6",
  "/inventory-operations?draftId=5",
  "/scheduled-maintenance?tab=blockers&workTask=4",
  "/scheduled-maintenance/warehouse-requests?source=operational&orderId=3",
  "/returns-center?tab=suppliers&focusId=8&focusPage=2",
  "/improvement-ideas?workIdea=1&workAction=idea_study",
  "/tickets/9?workNeed=3",
  "/purchase-orders?workView=specifications&focusId=8&focusPage=2",
  "/warehouse/receive-v2?poId=123&invoiceNumber=INV%2F2026",
];
type Entry = { href: string; state: any };
function browser(entries: Entry[] = [{ href: YOUR_WORK_PATH, state: null }], current = entries.length - 1) {
  const stack = entries.map(entry => ({ href: new URL(entry.href, "https://fixture.test").href, state: structuredClone(entry.state) }));
  let index = current;
  const win: any = new EventTarget();
  const sync = () => { win.location = new URL(stack[index].href); };
  const history = {
    get state() { return stack[index].state; }, get length() { return stack.length; },
    pushState(state: any, _title: string, href: string | URL) { stack.splice(index + 1); stack.push({ href: new URL(String(href), stack[index].href).href, state: structuredClone(state) }); index++; sync(); },
    replaceState(state: any, _title: string, href: string | URL) { stack[index] = { href: new URL(String(href), stack[index].href).href, state: structuredClone(state) }; sync(); },
    back: vi.fn(() => { if (index > 0) { index--; sync(); win.dispatchEvent(new Event("popstate")); } }),
    forward: vi.fn(() => { if (index + 1 < stack.length) { index++; sync(); win.dispatchEvent(new Event("popstate")); } }),
  };
  win.history = history; win.crypto = { randomUUID: () => nonce }; sync();
  vi.stubGlobal("window", win); vi.stubGlobal("history", history); vi.stubGlobal("location", win.location);
  const navigate = vi.fn((path: string, options?: { replace?: boolean; state?: any }) => browserNavigate(path, options));
  return { win, history, navigate, stack, get index() { return index; }, href: () => win.location.pathname + win.location.search + win.location.hash };
}
afterEach(() => vi.unstubAllGlobals());

describe("Your work actor-bound native history navigation", () => {
  it.each(["overdue", "required"] as const)("restores %s through in-page Back for every transaction family", tab => {
    for (const href of targets) {
      const b = browser([{ href: YOUR_WORK_PATH, state: { unrelated: { keep: true } } }]);
      openYourWorkTransaction(actor, tab, href, b.navigate);
      expect(b.href()).toBe(href); expect(b.history.length).toBe(2);
      expect(b.stack[0].state.unrelated).toEqual({ keep: true });
      expect(readYourWorkTab(b.stack[0].state, actor)).toBe(tab);
      expect(readYourWorkOrigin(b.history.state, actor, href)).not.toBeNull();
      const moved = returnToYourWork(actor, b.navigate);
      expect(moved).toBe(true); expect(b.history.back).toHaveBeenCalledTimes(1);
      expect(b.href()).toBe(YOUR_WORK_PATH); expect(readYourWorkTab(b.history.state, actor)).toBe(tab);
    }
  });
  it.each(["overdue", "required"] as const)("keeps %s across browser Back/Forward and document reload", tab => {
    const b = browser(); openYourWorkTransaction(actor, tab, targets[0], b.navigate);
    b.history.back(); expect(readYourWorkTab(b.history.state, actor)).toBe(tab);
    b.history.forward(); expect(b.href()).toBe(targets[0]); expect(readYourWorkOrigin(b.history.state, actor, b.href())).not.toBeNull();
    const reload = browser(b.stack, b.index);
    expect(returnToYourWork(actor, reload.navigate)).toBe(true);
    expect(readYourWorkTab(reload.history.state, actor)).toBe(tab);
  });
  it("uses a fixed safe Your work destination when a validated context survives without a previous history entry", () => {
    const origin = createYourWorkOrigin(actor, "required", targets[0], nonce);
    expect(origin).not.toBeNull();
    const b = browser([{ href: targets[0], state: { [YOUR_WORK_ORIGIN_STATE]: origin } }]);
    expect(returnToYourWork(actor, b.navigate)).toBe(true);
    expect(b.history.back).not.toHaveBeenCalled(); expect(b.href()).toBe(YOUR_WORK_PATH);
    expect(b.navigate).toHaveBeenCalledWith(YOUR_WORK_PATH, expect.objectContaining({ replace: true }));
    expect(readYourWorkTab(b.history.state, actor)).toBe("required");
  });
  it("does not make the Your work tab sticky for a fresh sidebar visit", () => {
    const b = browser(); openYourWorkTransaction(actor, "required", targets[0], b.navigate); b.history.back();
    expect(readYourWorkTab(b.history.state, actor)).toBe("required");
    b.navigate("/inventory"); b.navigate(YOUR_WORK_PATH);
    expect(readYourWorkTab(b.history.state, actor)).toBe("overdue");
  });
  it("leaves standalone/new-tab/direct links and ordinary in-page Back unchanged", () => {
    const b = browser([{ href: "/purchase-orders", state: { filters: "unchanged" } }, { href: targets[0], state: null }]);
    expect(returnToYourWork(actor, b.navigate)).toBe(false); expect(b.history.back).not.toHaveBeenCalled(); expect(b.navigate).not.toHaveBeenCalled();
    goBackOrFallback(b.navigate, "/purchase-orders"); expect(b.history.back).toHaveBeenCalledTimes(1); expect(b.href()).toBe("/purchase-orders");
    expect(b.history.state).toEqual({ filters: "unchanged" });
    const newTab = browser([{ href: targets[0], state: null }]);
    expect(returnToYourWork(actor, newTab.navigate)).toBe(false); expect(newTab.navigate).not.toHaveBeenCalled();
  });
  it.each([
    { ...actor, id: 22 }, { ...actor, role: "senior_management" }, { ...actor, isActive: 0 }, { ...actor, role: "delegate" }, null,
  ])("does not use another actor's context: %s", changed => {
    const b = browser(); openYourWorkTransaction(actor, "required", targets[0], b.navigate);
    expect(readYourWorkOrigin(b.history.state, changed as any, b.href())).toBeNull();
    const count = b.navigate.mock.calls.length;
    expect(returnToYourWork(changed as any, b.navigate)).toBe(false); expect(b.navigate).toHaveBeenCalledTimes(count);
    b.history.back(); expect(readYourWorkTab(b.history.state, changed as any)).toBe("overdue");
  });
  it("rejects a target mismatch and unknown/missing source metadata", () => {
    const origin = createYourWorkOrigin(actor, "required", targets[0], nonce);
    expect(readYourWorkOrigin({}, actor, targets[0])).toBeNull();
    expect(readYourWorkOrigin({ [YOUR_WORK_ORIGIN_STATE]: {} }, actor, targets[0])).toBeNull();
    expect(readYourWorkOrigin({ [YOUR_WORK_ORIGIN_STATE]: origin }, actor, targets[1])).toBeNull();
    expect(readYourWorkTab({ [YOUR_WORK_TAB_STATE]: { tab: "invalid" } }, actor)).toBe("overdue");
  });
  it.each(["https://evil.example/path", "//evil.example/path", "javascript:alert(1)", "data:text/html,unsafe", "/\\evil.example", ""])('refuses arbitrary origin target %j', href => {
    expect(createYourWorkOrigin(actor, "required", href, nonce)).toBeNull();
  });
  it.each(["", "has space", "has/slash", "x".repeat(101)])("rejects an invalid origin nonce %j", invalid => {
    expect(createYourWorkOrigin(actor, "required", targets[0], invalid)).toBeNull();
  });
  it.each([
    { source: "/purchase-orders" }, { source: "https://evil.example" }, { version: 2 }, { tab: "invalid" },
    { token: "" }, { token: "bad/token" }, { userId: -1 }, { userRole: "admin" },
  ])("rejects malformed origin fields %s", changed => {
    const origin = createYourWorkOrigin(actor, "required", targets[0], nonce)!;
    const state = { [YOUR_WORK_ORIGIN_STATE]: { ...origin, ...changed } };
    expect(readYourWorkOrigin(state, actor, targets[0])).toBeNull();
  });
  it("does not turn Your work itself into a transaction destination", () => {
    expect(createYourWorkOrigin(actor, "required", YOUR_WORK_PATH, nonce)).toBeNull();
    expect(createYourWorkOrigin(actor, "required", YOUR_WORK_PATH + "?tab=required", nonce)).toBeNull();
  });
  it("does not interpret arbitrary returnTo URL data as navigation authority", () => {
    const b = browser([{ href: targets[0] + "&returnTo=https%3A%2F%2Fevil.example", state: { returnTo: "https://evil.example", fromYourWork: true } }]);
    expect(returnToYourWork(actor, b.navigate)).toBe(false); expect(b.navigate).not.toHaveBeenCalled(); expect(b.history.back).not.toHaveBeenCalled();
  });
});
