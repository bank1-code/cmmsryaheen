import { beforeEach, describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { protectedProcedure, router } from "../_core/trpc";
import { assertBranchRpc } from "../_core/authz/branch-guard";
import {
  branchWhere,
  currentBranches,
  requireRecords,
  withBranches,
} from "../_core/authz/branch-scope";

const fixture = vi.hoisted(() => ({
  branches: [{ id: 1, siteId: 10 }],
  reads: 0,
}));
vi.mock("../_core/authz/branch-scope", async importOriginal => ({
  ...(await importOriginal<typeof import("../_core/authz/branch-scope")>()),
  loadBranches: async (actorId: number) => {
    fixture.reads++;
    return { actorId, branches: [...fixture.branches] };
  },
}));
const one = { actorId: 3, branches: [{ id: 1, siteId: 10 }] };
const multi = {
  actorId: 3,
  branches: [...one.branches, { id: 2, siteId: 12 }],
};
const a = { sectionId: 1, siteId: 10 },
  b = { sectionId: 2, siteId: 12 };
const denied = { code: "FORBIDDEN" };
const api = router({
  sections: router({
    list: protectedProcedure.query(
      () => currentBranches()?.branches.map(b => b.id) ?? "all"
    ),
  }),
  tickets: router({
    create: protectedProcedure
      .input(z.object({ siteId: z.number(), sectionId: z.number() }))
      .mutation(() => true),
  }),
  audit: router({ list: protectedProcedure.query(() => true) }),
});
const caller = (role = "purchase_manager") =>
  api.createCaller({
    user: { id: 3, role, isActive: 1 },
    req: {},
    res: {},
  } as any);
beforeEach(() => {
  fixture.branches = [...one.branches];
  fixture.reads = 0;
});
describe("branch scope", () => {
  it("reloads on each RPC and denies a direct foreign write", async () => {
    const user = caller();
    expect(await user.sections.list()).toEqual([1]);
    fixture.branches = [...multi.branches];
    expect(await user.sections.list()).toEqual([1, 2]);
    fixture.branches = [];
    expect(await user.sections.list()).toEqual([]);
    await expect(user.tickets.create(a)).rejects.toMatchObject(denied);
    expect(fixture.reads).toBe(4);
  });
  it("rejects unlisted actions before database access", async () => {
    await expect(caller().audit.list()).rejects.toMatchObject(denied);
    expect(fixture.reads).toBe(0);
  });
  it.each(["owner", "admin", "maintenance_manager"])(
    "preserves %s",
    async role => {
      expect(await caller(role).sections.list()).toBe("all");
      expect(fixture.reads).toBe(0);
    }
  );
  it("checks all purchase rows and the region, even with a valid header", async () => {
    await assertBranchRpc(multi, "purchaseOrders.create", {
      ...a,
      items: [a, b],
    });
    await expect(
      assertBranchRpc(one, "purchaseOrders.create", { ...a, items: [a, b] })
    ).rejects.toMatchObject(denied);
    await expect(
      assertBranchRpc(multi, "purchaseOrders.saveDraft", {
        ...a,
        items: [{ ...b, siteId: 10 }],
      })
    ).rejects.toMatchObject(denied);
    await expect(
      assertBranchRpc({ ...one, branches: [] }, "tickets.create", a)
    ).rejects.toMatchObject(denied);
    await expect(
      assertBranchRpc(
        multi,
        "tickets.create",
        { ...a, assetId: 22 },
        async () => [{ id: 22, ...b }]
      )
    ).rejects.toMatchObject(denied);
  });
  it("scopes uploads, print, translated IDs, writes and details independently", async () => {
    const check = vi.fn(async (_t: string, ids: number[]) => {
      if (ids.includes(5)) throw denied;
      return [{ id: 4, ...a }];
    });
    for (const [path, data] of [
      ["tickets.getById", { id: 5 }],
      ["tickets.confirmCompletion", { id: 5 }],
      ["purchaseOrders.documentPermission", { poId: 5 }],
      ["purchaseOrders.itemHistory", { itemId: 5 }],
      ["attachments.list", { entityType: "ticket", entityId: 5 }],
      [
        "translation.getBatchTranslations",
        { entityType: "ASSET", entityIds: [4, 5] },
      ],
      ["warehouseIssueBatches.getById", { id: 5 }],
      ["assets.update", { id: 5 }],
    ] as const)
      await expect(
        assertBranchRpc(one, path, data, check)
      ).rejects.toMatchObject(denied);
    expect(check).toHaveBeenCalledTimes(8);
  });
  it("deduplicates parent IDs in 500s, fails closed on missing parents, propagates failures", async () => {
    const ids = Array.from({ length: 1010 }, (_, i) => i + 1);
    let cursor = 0;
    const query = vi.fn(async () => {
      const chunk = ids.slice(cursor, cursor + 500);
      cursor += 500;
      return chunk.map(id => ({ id }));
    });
    await requireRecords("tickets", [...ids, ...ids], one, query);
    expect(query).toHaveBeenCalledTimes(3);
    await expect(
      requireRecords("tickets", [1, 2], one, async () => [{ id: 1 }])
    ).rejects.toMatchObject(denied);
    await expect(
      requireRecords("tickets", [1], one, async () => {
        throw Error("offline");
      })
    ).rejects.toThrow("offline");
  });
  it("isolates concurrent queries and checks hidden PO members", async () => {
    const dialect = new MySqlDialect();
    await Promise.all(
      [one, multi].map(scope =>
        withBranches(scope, async () => {
          await Promise.resolve();
          expect(currentBranches()).toBe(scope);
          const statement = dialect.sqlToQuery(branchWhere("purchase_orders")!);
          expect(statement.sql).toContain("NOT EXISTS");
          expect(statement.sql).toContain("ln.sectionId");
          expect(statement.params.includes(12)).toBe(scope === multi);
        })
      )
    );
    expect(branchWhere("tickets")).toBeUndefined();
  });
});
