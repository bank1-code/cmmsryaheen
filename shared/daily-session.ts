/** 03:00 Asia/Riyadh is 00:00 UTC; Riyadh has no daylight-saving shift. */
export const DAILY_SESSION_DAY_MS = 86_400_000;

function validTime(now: number) {
  if (!Number.isFinite(now)) throw new RangeError("Invalid session time");
  return now;
}

export function dailySessionCutoffMs(now = Date.now()): number {
  return Math.floor(validTime(now) / DAILY_SESSION_DAY_MS) * DAILY_SESSION_DAY_MS;
}

export function nextDailySessionCutoffMs(now = Date.now()): number {
  return dailySessionCutoffMs(now) + DAILY_SESSION_DAY_MS;
}

/** Reporting days start at 03:00 Riyadh, matching the session boundary. */
export function dailySessionDayKey(now = Date.now()): string {
  return new Date(dailySessionCutoffMs(now)).toISOString().slice(0, 10);
}

export function dailySessionWindow(day: string): { startMs: number; endMs: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError("Invalid session day");
  const startMs = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || dailySessionDayKey(startMs) !== day) throw new RangeError("Invalid session day");
  return { startMs, endMs: startMs + DAILY_SESSION_DAY_MS };
}

export function dailySessionLifetimeMs(now = Date.now(), requestedMs = DAILY_SESSION_DAY_MS): number {
  if (!Number.isFinite(requestedMs) || requestedMs <= 0) throw new RangeError("Invalid session lifetime");
  return Math.min(requestedMs, nextDailySessionCutoffMs(now) - now);
}

/** Legacy sessions without an issued-at claim require one fresh login after deployment. */
export function isCurrentDailySession(issuedAt: unknown, expiresAt: unknown, now = Date.now()): boolean {
  const cutoffSeconds = dailySessionCutoffMs(now) / 1000;
  return typeof issuedAt === "number" && Number.isSafeInteger(issuedAt)
    && typeof expiresAt === "number" && Number.isSafeInteger(expiresAt)
    && issuedAt >= cutoffSeconds && issuedAt <= Math.floor(now / 1000)
    && expiresAt > Math.floor(now / 1000)
    && expiresAt <= nextDailySessionCutoffMs(now) / 1000;
}
