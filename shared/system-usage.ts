import { z } from "zod";
import { dailySessionWindow } from "./daily-session";

/** Metadata-only usage monitoring; access never grants business-record permissions. */
export const SYSTEM_USAGE_PATH = "/system-usage";
export type SystemUsageActor = { id: number; role: string; isActive?: number | boolean };
export function activeSystemUsageActor(actor: SystemUsageActor | null | undefined): actor is SystemUsageActor {
  return !!actor && Number.isSafeInteger(actor.id) && actor.id > 0 && (actor.isActive === 1 || actor.isActive === true);
}
export function canAccessSystemUsage(actor: SystemUsageActor | null | undefined): boolean {
  return activeSystemUsageActor(actor) && (actor.role === "owner" || actor.role === "admin");
}
export function systemUsageRpcAllowed(actor: SystemUsageActor | null | undefined, type: string, path: string): boolean {
  if (path !== "systemUsage" && !path.startsWith("systemUsage.")) return true;
  if (path === "systemUsage.record") return type === "mutation" && activeSystemUsageActor(actor);
  return type === "query" && (path === "systemUsage.summary" || path === "systemUsage.timeline") && canAccessSystemUsage(actor);
}
export const systemUsageDayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "تاريخ غير صالح");
export const systemUsageRecordInput = z.object({ events: z.array(z.object({
  eventId: z.string().uuid(), kind: z.enum(["page", "dialog", "interaction"]),
  path: z.string().min(1).max(220).regex(/^\/[A-Za-z0-9_/-]*$/),
  title: z.string().trim().max(120).optional(), reference: z.string().trim().max(120).optional(),
}).strict()).min(1).max(20) }).strict();
export const systemUsageSummaryInput = z.object({ day: systemUsageDayInput, search: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).max(100000).default(1), pageSize: z.number().int().min(1).max(50).default(20),
});
export const systemUsageTimelineInput = z.object({ day: systemUsageDayInput, userId: z.number().int().positive().optional(), search: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).max(100000).default(1), pageSize: z.number().int().min(1).max(100).default(50),
});
export type SystemUsageRecordInput = z.infer<typeof systemUsageRecordInput>;
export type SystemUsageSummaryInput = z.infer<typeof systemUsageSummaryInput>;
export type SystemUsageTimelineInput = z.infer<typeof systemUsageTimelineInput>;
export type SystemUsageKind = "login" | "page" | "dialog" | "interaction" | "operation";
export type SystemUsageOutcome = "success" | "failure" | "not_completed";
export type SystemUsageEvent = { id: number; at: string; kind: SystemUsageKind; source: "client" | "server";
  path: string | null; title: string | null; reference: string | null; rpcPath: string | null; outcome: SystemUsageOutcome | null };
export type SystemUsageUserSummary = { userId: number; name: string | null; username: string | null; role: string; isActive: number;
  firstLoginAt: string | null; firstActivityAt: string | null; lastActivityAt: string | null; lastEvent: SystemUsageEvent | null };
export type SystemUsageSummary = { enabled: boolean; day: string; generatedAt: string; rows: SystemUsageUserSummary[]; total: number; page: number; pageSize: number };
export type SystemUsageTimeline = { enabled: boolean; day: string; generatedAt: string;
  rows: Array<SystemUsageEvent & { userId: number; name: string | null; username: string | null; role: string }>; total: number; page: number; pageSize: number };

/** 03:00 Riyadh is 00:00 UTC; all persisted usage timestamps are explicit UTC. */
export function systemUsageDayWindow(day: string): { startMs: number; endMs: number } {
  systemUsageDayInput.parse(day);
  return dailySessionWindow(day);
}
