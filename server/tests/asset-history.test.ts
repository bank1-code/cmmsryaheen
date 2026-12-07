import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const port = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../_core/db/client", () => port);
vi.mock("../_core/env", () => ({ ENV: {} }));
import { getAssetMaintenanceHistory, getAssetMaintenanceStats, calculateAssetMetrics } from "../_core/db/assets";

const dialect = new MySqlDialect();
function database(results: unknown[][]) {
  const reads: Array<{ table: string; where?: ReturnType<MySqlDialect["sqlToQuery"]> }> = [];
  const update = vi.fn(() => { throw new Error("Unexpected metrics write"); });
  const db = {
    select: vi.fn(() => ({ from(table: any) {
      const read: typeof reads[number] = { table: getTableName(table) }; reads.push(read);
      if (!["tickets", "asset_metrics"].includes(read.table)) throw Error("Removed/unrelated table query: " + read.table);
      const result = results.shift() ?? [];
      return { where(where: any) { read.where = dialect.sqlToQuery(where); return {
        then(resolve: any, reject: any) { return Promise.resolve(result).then(resolve, reject); },
        orderBy: async () => result, limit: async () => result,
      }; } };
    } })), update,
  };
  return { db, reads, update };
}
beforeEach(() => vi.clearAllMocks());
describe("Actual asset history readers after legacy maintenance retirement", () => {
  it("reads only this asset's tickets and preserves empty compatibility arrays", async () => {
    const tickets = [{ id: 7, assetId: 42, status: "new" }];
    const source = database([tickets]); port.getDb.mockResolvedValue(source.db);
    expect(await getAssetMaintenanceHistory(42)).toEqual({ tickets, pmPlans: [], workOrders: [] });
    expect(source.reads.map(read => read.table)).toEqual(["tickets"]);
    expect(source.reads[0].where?.params).toEqual([42]);
    expect(source.update).not.toHaveBeenCalled();
  });
  it("keeps ticket count and existing open-status boundaries, with zero retired totals", async () => {
    const source = database([[{ cnt: 5 }], [{ cnt: 2 }]]); port.getDb.mockResolvedValue(source.db);
    expect(await getAssetMaintenanceStats(42)).toEqual({ totalTickets: 5, openTickets: 2, totalPMPlans: 0, totalWorkOrders: 0, completedWorkOrders: 0 });
    expect(source.reads.map(read => read.table)).toEqual(["tickets", "tickets"]);
    expect(source.reads[0].where?.params).toEqual([42]);
    expect(source.reads[1].where?.params).toEqual([42, "closed", "rejected"]);
  });
  it("keeps each asset request independent", async () => {
    const source = database([[{ id: 1 }], [{ id: 2 }]]); port.getDb.mockResolvedValue(source.db);
    expect((await getAssetMaintenanceHistory(42)).tickets).toEqual([{ id: 1 }]);
    expect((await getAssetMaintenanceHistory(43)).tickets).toEqual([{ id: 2 }]);
    expect(source.reads.map(read => read.where?.params)).toEqual([[42], [43]]);
  });
  it("retains the unavailable database response without inventing history", async () => {
    port.getDb.mockResolvedValue(null);
    expect(await getAssetMaintenanceHistory(42)).toEqual({ tickets: [], pmPlans: [], workOrders: [] });
    expect(await getAssetMaintenanceStats(42)).toBeNull();
  });
  it("propagates query failure rather than hiding it as zero history", async () => {
    const failure = new Error("fixture outage"); port.getDb.mockRejectedValue(failure);
    await expect(getAssetMaintenanceHistory(42)).rejects.toBe(failure);
    await expect(getAssetMaintenanceStats(42)).rejects.toBe(failure);
  });
  it("preserves ticket-based asset metrics and the shared asset_metrics table", async () => {
    const tickets = [{ id: 7, status: "closed", createdAt: new Date("2026-12-01T00:00:00Z"), closedAt: new Date("2026-12-01T02:00:00Z") }];
    const source = database([tickets, [{ id: 9, assetId: 42 }]]);
    const set = vi.fn(() => ({ where: vi.fn(async () => undefined) })); source.update.mockImplementation(() => ({ set }) as never);
    port.getDb.mockResolvedValue(source.db);
    await calculateAssetMetrics(42);
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ totalTickets: 1, closedTickets: 1, mttr: "2", totalDowntime: 120 }));
    expect(source.reads.map(read => read.table)).toEqual(["tickets", "asset_metrics"]);
  });
});
