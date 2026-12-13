import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import {
  auditLogs,
  users,
  userBranchAssignments as links,
  sites,
  sections,
} from "../../../drizzle/schema";
import { getDb, withTransaction } from "./client";
import { z } from "zod";

export const branchInput = z
  .array(z.number().int().positive())
  .max(500)
  .optional();

export async function directoryWithBranches<T extends { id: number }>(
  rows: T[]
) {
  const database = await getDb();
  if (!database) throw new Error("Database unavailable");
  const ids = new Map<number, number[]>();
  for (const row of await database.select().from(links)) {
    const list = ids.get(row.userId) ?? [];
    list.push(row.branchId);
    ids.set(row.userId, list);
  }
  return rows.map(row => ({ ...row, branchIds: ids.get(row.id) ?? [] }));
}

// Lock the user before replacing grants. A role change and its audit event
// commit together, including removal of obsolete grants when leaving the role.
export function saveBranchUser(
  actorId: number,
  id: number | null,
  role: string | undefined,
  requested: number[] | undefined,
  action: string,
  fields: Record<string, unknown>,
  create?: (tx: any) => Promise<number | null>
) {
  return withTransaction(async tx => {
    const userId = id ?? (await create?.(tx));
    if (!userId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const [old] = await tx
      .select({ role: users.role, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!old) throw new TRPCError({ code: "NOT_FOUND" });
    const oldIds = (
      await tx.select().from(links).where(eq(links.userId, userId))
    ).map((r: { branchId: number }) => r.branchId);
    const manager = (role ?? old.role) === "purchase_manager";
    const branchIds = manager
      ? Array.from(
          new Set<number>(
            requested ?? (old.role === "purchase_manager" ? oldIds : [])
          )
        )
      : [];
    if (manager && branchIds.length) {
      const active = await tx
        .select({ id: sections.id })
        .from(sections)
        .innerJoin(sites, eq(sites.id, sections.siteId))
        .where(
          and(
            inArray(sections.id, branchIds),
            eq(sections.isActive, 1),
            eq(sites.isActive, 1)
          )
        )
        .for("update");
      if (active.length !== branchIds.length)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "اختر فروعًا نشطة ضمن مناطق نشطة",
        });
    }
    if (id && Object.values(fields).some(value => value !== undefined))
      await tx.update(users).set(fields).where(eq(users.id, userId));
    if (oldIds.length) await tx.delete(links).where(eq(links.userId, userId));
    if (branchIds.length)
      await tx
        .insert(links)
        .values(branchIds.map(branchId => ({ userId, branchId })));
    await tx
      .insert(auditLogs)
      .values({
        userId: actorId,
        action,
        entityType: "user",
        entityId: userId,
        oldValues: id ? { ...old, branchIds: oldIds } : null,
        newValues: { ...fields, branchIds },
      });
    return userId as number;
  });
}
