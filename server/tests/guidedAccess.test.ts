import { describe, it, expect, vi } from "vitest";
import {
  canStartTraining,
  checkTrainingGrant,
  issueTrainingGrant,
} from "../guided/access";
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { nextDailySessionCutoffMs } from "@shared/daily-session";

const secret = randomUUID();
const operator = { role: "owner", id: 17, openId: "fixture", isActive: 1 };
describe("production operator authorization for training", () => {
  it.each(["admin", "owner"])(
    "allows an active %s for this browser session",
    async role => {
      const actor = { ...operator, role };
      const grant = await issueTrainingGrant(actor, secret);
      expect(await checkTrainingGrant(grant, secret, async () => actor)).toBe(
        true
      );
    }
  );
  it.each([
    "observer",
    "technician",
    "warehouse",
    "maintenance_manager",
    "purchase_manager",
    "senior_management",
    "user",
  ])("denies a %s even on direct access", async role => {
    const actor = { ...operator, role };
    expect(canStartTraining(actor)).toBe(false);
    await expect(issueTrainingGrant(actor, secret)).rejects.toThrow();
  });
  it("denies unauthenticated callers and plain flags without accessing the operator database", async () => {
    const read = vi.fn();
    const appToken = await new SignJWT({ id: operator.id })
      .setSubject(operator.openId)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(secret));
    for (const value of [undefined, "1", appToken])
      expect(await checkTrainingGrant(value, secret, read)).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
  it("rechecks role, identity and activation on consecutive requests including downloads", async () => {
    const grant = await issueTrainingGrant(operator, secret);
    const read = vi
      .fn()
      .mockResolvedValueOnce(operator)
      .mockResolvedValueOnce({ ...operator, isActive: 0 })
      .mockResolvedValueOnce({ ...operator, role: "technician" })
      .mockResolvedValueOnce({ ...operator, id: 18 })
      .mockResolvedValueOnce(undefined);
    for (const result of [true, false, false, false, false])
      expect(await checkTrainingGrant(grant, secret, read)).toBe(result);
    expect(read).toHaveBeenCalledTimes(5);
    expect(read).toHaveBeenCalledWith(operator.openId);
  });
  it("rejects a grant after the session boundary", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-14T10:35:00Z"));
      const grant = await issueTrainingGrant(operator, secret);
      vi.setSystemTime(nextDailySessionCutoffMs() + 5000);
      expect(
        await checkTrainingGrant(grant, secret, async () => operator)
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
