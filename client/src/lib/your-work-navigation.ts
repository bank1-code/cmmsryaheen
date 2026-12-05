import { canReadYourWork, YOUR_WORK_PATH, type YourWorkIdentity } from "@shared/your-work";
import { writeHistoryEntryState } from "./backStack";

export type YourWorkTab = "overdue" | "required";
export const YOUR_WORK_TAB_STATE = "cmmsYourWorkTab";
export const YOUR_WORK_ORIGIN_STATE = "cmmsYourWorkOrigin";
type SourceEntry = { version: 1; source: typeof YOUR_WORK_PATH; userId: number; userRole: string; tab: YourWorkTab; token: string };
export type YourWorkOrigin = SourceEntry & { target: string };
export type YourWorkNavigate = (path: string, options?: { replace?: boolean; state?: unknown }) => void;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const tabValue = (value: unknown): value is YourWorkTab => value === "overdue" || value === "required";

/** A local address only; the return destination is never accepted from a URL. */
function localAddress(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020]/.test(value)) return null;
  try {
    const url = new URL(value, "https://cmms.invalid");
    return url.origin === "https://cmms.invalid" ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch { return null; }
}
function currentAddress(): string {
  return typeof window === "undefined" ? "" : `${window.location.pathname}${window.location.search}${window.location.hash}`;
}
function validEntry(value: unknown, actor: YourWorkIdentity | null | undefined): value is SourceEntry {
  if (!object(value) || !canReadYourWork(actor)) return false;
  return value.version === 1 && value.source === YOUR_WORK_PATH && value.userId === actor.id && value.userRole === actor.role
    && tabValue(value.tab) && typeof value.token === "string" && /^[A-Za-z0-9-]{1,100}$/.test(value.token);
}
function token(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
export function readYourWorkTab(state: unknown, actor: YourWorkIdentity | null | undefined): YourWorkTab {
  const entry = object(state) ? state[YOUR_WORK_TAB_STATE] : undefined;
  return validEntry(entry, actor) ? entry.tab : "overdue";
}
export function createYourWorkOrigin(actor: YourWorkIdentity | null | undefined, tab: YourWorkTab, targetHref: string, nonce = token()): YourWorkOrigin | null {
  const target = localAddress(targetHref);
  if (!canReadYourWork(actor) || !tabValue(tab) || !target || target.split(/[?#]/, 1)[0] === YOUR_WORK_PATH || !/^[A-Za-z0-9-]{1,100}$/.test(nonce)) return null;
  return { version: 1, source: YOUR_WORK_PATH, userId: actor.id, userRole: actor.role, tab, token: nonce, target };
}
export function readYourWorkOrigin(state: unknown, actor: YourWorkIdentity | null | undefined, currentHref: string): YourWorkOrigin | null {
  const entry = object(state) ? state[YOUR_WORK_ORIGIN_STATE] : undefined;
  const current = localAddress(currentHref);
  const target = object(entry) ? entry.target : undefined;
  return validEntry(entry, actor) && current && target === current && localAddress(target) === current
    ? entry as YourWorkOrigin : null;
}
function sourceOf(origin: YourWorkOrigin): SourceEntry {
  const { target: _target, ...source } = origin;
  return source;
}
export function persistYourWorkTab(actor: YourWorkIdentity | null | undefined, tab: YourWorkTab): void {
  if (typeof window === "undefined" || window.location.pathname !== YOUR_WORK_PATH || !window.history?.replaceState) return;
  const origin = createYourWorkOrigin(actor, tab, "/tickets", token());
  if (!origin) return;
  writeHistoryEntryState(YOUR_WORK_TAB_STATE, sourceOf(origin));
}
/** Only a row actually opened from YourWork receives origin metadata. Fresh sidebar visits stay clean. */
export function openYourWorkTransaction(actor: YourWorkIdentity | null | undefined, tab: YourWorkTab, href: string, navigate: YourWorkNavigate): void {
  const address = localAddress(href);
  if (!address) return;
  const origin = createYourWorkOrigin(actor, tab, address);
  if (!origin || typeof window === "undefined" || window.location.pathname !== YOUR_WORK_PATH || !window.history?.replaceState) {
    navigate(address); return;
  }
  writeHistoryEntryState(YOUR_WORK_TAB_STATE, sourceOf(origin));
  navigate(address, { state: { [YOUR_WORK_ORIGIN_STATE]: origin } });
}
/** No origin => caller retains its original behavior. Browser Back remains native. */
export function returnToYourWork(actor: YourWorkIdentity | null | undefined, navigate: YourWorkNavigate): boolean {
  if (typeof window === "undefined") return false;
  const origin = readYourWorkOrigin(window.history?.state, actor, currentAddress());
  if (!origin) return false;
  if (window.history.length > 1) window.history.back();
  else navigate(YOUR_WORK_PATH, { replace: true, state: { [YOUR_WORK_TAB_STATE]: sourceOf(origin) } });
  return true;
}
