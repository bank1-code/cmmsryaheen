import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { users, technicians, tickets, centerCategories, purchaseOrders, purchaseOrderItems } from "../../drizzle/schema";

const port = vi.hoisted(() => ({ db: null as any }));
vi.mock("../_core/db/client", () => ({ getDb: async () => port.db }));
vi.mock("../_core/env", () => ({ ENV: {} }));
import { getTechnicianPerformance, getExternalTechnicianPerformance, getDashboardStats } from "../_core/db/reports";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
let memory: any;
let queries: Array<{ sql: string; params: any[] }>;
const timestamp = (value: any) => value instanceof Date ? value.toISOString().slice(0, 19).replace("T", " ") : value;
const insert = (table: string, value: Record<string, any>) => {
  const keys = Object.keys(value);
  memory.prepare(`INSERT INTO ${table} (${keys.map(key => `\`${key}\``).join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...keys.map(key => timestamp(value[key])));
};
function ticket(id: number, status: string, values: Record<string, any> = {}) {
  insert("tickets", { id, ticketNumber: `MT-FIXTURE-${id}`, status, assignedToId: 1, assignedTechnicianId: null,
    siteId: 1, sectionId: 2, createdAt: "2026-12-01 00:00:00", assignedAt: "2026-12-01 01:00:00", closedAt: null,
    priority: "high", categoryId: 1, category: "Legacy electrical", ...values });
}
function performanceFixture() {
  insert("users", { id: 1, role: "technician", isActive: 1, name: "Ali Engineer", email: "ali@fixture.invalid" });
  insert("users", { id: 2, role: "technician", isActive: 1, name: "Other technician" });
  insert("users", { id: 3, role: "warehouse", isActive: 1, name: "Not a technician" });
  insert("technicians", { id: 11, name: "External technician", specialty: "Electrical", status: "active" });
  insert("center_categories", { id: 1, name: "Electrical" });
  ticket(10, "closed", { closedAt: "2026-12-01 02:00:00" });
  ticket(11, "requester_confirmed", { closedAt: "2026-12-01 06:00:00" });
  ticket(12, "repaired"); ticket(13, "verified"); ticket(14, "in_progress"); ticket(15, "pending_triage");
  const external = { assignedToId: null, assignedTechnicianId: 11 };
  ticket(20, "closed", { ...external, closedAt: "2026-12-01 03:00:00" });
  ticket(21, "requester_confirmed", { ...external, closedAt: "2026-12-01 07:00:00" });
  ticket(22, "repaired", external); ticket(23, "verified", external); ticket(24, "in_progress", external); ticket(25, "pending_triage", external);
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-03T10:00:00.000Z"));
  memory = new DatabaseSync(":memory:"); queries = [];
  for (const table of [users, technicians, tickets, centerCategories, purchaseOrders, purchaseOrderItems]) {
    const columns = Object.values(getTableColumns(table)) as any[];
    memory.exec(`CREATE TABLE \`${getTableName(table)}\` (${columns.map(column => `\`${column.name}\` ${column.name === "id" ? "INTEGER PRIMARY KEY" : ["number", "boolean"].includes(column.dataType) ? "NUMERIC" : "TEXT"}`).join(",")})`);
  }
  memory.function("NOW", () => new Date().toISOString().slice(0, 19).replace("T", " "));
  memory.function("CURDATE", () => new Date().toISOString().slice(0, 10));
  // Production Drizzle builds the real MySQL SELECTs. Only MySQL date-function
  // syntax is adapted to disposable SQLite; status predicates and bound values are unchanged.
  const driver = { query: async (config: string | { sql: string; rowsAsArray?: boolean }, params: any[] = []) => {
    const original = typeof config === "string" ? config : config.sql;
    const bound = params.map(timestamp); queries.push({ sql: original, params: bound });
    const executable = original
      .replace(/DATE_SUB\(CURDATE\(\),\s*INTERVAL \? DAY\)/gi, "datetime(CURDATE(), printf('%+d days', -?))")
      .replace(/DATE_SUB\(NOW\(\),\s*INTERVAL 48 HOUR\)/gi, "datetime(NOW(), '-48 hours')");
    if (!/^\s*SELECT\b/i.test(executable)) throw Error("Only isolated report SELECTs are allowed");
    const statement = memory.prepare(executable);
    statement.setReturnArrays(typeof config !== "string" && config.rowsAsArray === true);
    return [statement.all(...bound), []];
  } };
  port.db = drizzle({ client: driver as any });
  performanceFixture();
});
afterEach(() => { port.db = null; memory.close(); vi.useRealTimers(); });
const ownInternal = async (filters: Parameters<typeof getTechnicianPerformance>[0] = {}) => (await getTechnicianPerformance(filters)).find(row => row.technician.id === 1)!;
const ownExternal = async (filters: Parameters<typeof getExternalTechnicianPerformance>[0] = {}) => (await getExternalTechnicianPerformance(filters)).find(row => row.technician.id === 11)!;
const completedPredicates = () => queries.filter(query => query.params.includes("requester_confirmed"));

describe("technician completion classification through actual SQL and returned reports", () => {
  it("counts confirmed internal tickets as completed without removing repaired/verified or moving confirmed work into pending", async () => {
    const result = await ownInternal({ technicianName: "  ALI  ", siteId: 1, sectionId: 2 });
    expect(result).toMatchObject({ totalAssigned: 6, completed: 4, inProgress: 1, pending: 1, completionRate: 67,
      avgResolutionHours: 4, minResolutionHours: 2, maxResolutionHours: 6, performanceScore: 66,
      priorityBreakdown: { high: 6 }, categoryBreakdown: { Electrical: 6 } });
    expect(result.monthlyTrend.find(row => row.month === "2026-12")).toEqual({ month: "2026-12", assigned: 6, completed: 2 });
    const clauses = completedPredicates();
    expect(clauses).toHaveLength(8); // completed cohort, resolution cohort and the six existing monthly closure cohorts.
    expect(clauses.every(query => query.params.includes("closed"))).toBe(true);
    expect(clauses.some(query => query.params.includes("repaired") && query.params.includes("verified"))).toBe(true);
  });
  it("counts confirmed external tickets with the same completion and original assignment-to-closure durations", async () => {
    const result = await ownExternal();
    expect(result).toMatchObject({ totalAssigned: 6, completed: 4, inProgress: 1, pending: 1, completionRate: 67,
      avgResolutionHours: 4, minResolutionHours: 2, maxResolutionHours: 6, performanceScore: 66, technician: { isExternal: true } });
    expect(completedPredicates()).toHaveLength(2);
    expect(completedPredicates().every(query => query.params.includes("closed"))).toBe(true);
  });
  it.each(["internal", "external"] as const)("preserves every %s statistic when an already closed ticket is requester-confirmed", async type => {
    const id = type === "internal" ? 11 : 21;
    const report = type === "internal" ? ownInternal : ownExternal;
    memory.prepare("UPDATE tickets SET status='closed' WHERE id=?").run(id);
    const before = await report();
    memory.prepare("UPDATE tickets SET status='requester_confirmed' WHERE id=?").run(id);
    const after = await report();
    expect(after).toEqual(before);
    expect(memory.prepare("SELECT closedAt FROM tickets WHERE id=?").get(id).closedAt).toBe(type === "internal" ? "2026-12-01 06:00:00" : "2026-12-01 07:00:00");
  });
  it("preserves internal creator-date cohorts, closure-date durations, site/section/name and assignee filters", async () => {
    ticket(31, "requester_confirmed", { createdAt: "2026-11-01 00:00:00", closedAt: "2026-12-01 10:00:00" });
    ticket(32, "requester_confirmed", { closedAt: "2026-12-03 08:00:00" });
    ticket(33, "requester_confirmed", { siteId: 2, closedAt: "2026-12-01 08:00:00" });
    ticket(34, "requester_confirmed", { sectionId: 3, closedAt: "2026-12-01 08:00:00" });
    ticket(35, "requester_confirmed", { assignedToId: 2, closedAt: "2026-12-01 08:00:00" });
    const filters = { technicianName: "ALI", siteId: 1, sectionId: 2, dateFrom: new Date("2026-12-01T00:00:00Z"), dateTo: new Date("2026-12-02T23:59:59Z") };
    const all = await getTechnicianPerformance(filters); expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ technician: { id: 1 }, totalAssigned: 7, completed: 5, inProgress: 1, pending: 1,
      avgResolutionHours: 246, minResolutionHours: 2, maxResolutionHours: 730,
      priorityBreakdown: { high: 7 }, categoryBreakdown: { Electrical: 7 } });
    expect(all[0].monthlyTrend.find(row => row.month === "2026-12")).toEqual({ month: "2026-12", assigned: 7, completed: 4 });
    expect(queries.some(query => /createdAt/.test(query.sql) && query.params.some(value => typeof value === "string" && /^2026-12-01 00:00:00(?:\.000)?$/.test(value)))).toBe(true);
    expect(completedPredicates().some(query => /closedAt/.test(query.sql))).toBe(true);
  });
  it("preserves external creator-date versus closure-date cohorts and separates a different external assignee", async () => {
    const external = { assignedToId: null, assignedTechnicianId: 11 };
    ticket(31, "requester_confirmed", { ...external, createdAt: "2026-11-01 00:00:00", assignedAt: "2026-11-01 01:00:00", closedAt: "2026-12-01 11:00:00" });
    ticket(32, "requester_confirmed", { ...external, closedAt: "2026-12-03 09:00:00" });
    insert("technicians", { id: 12, name: "Another external", status: "active" });
    ticket(33, "requester_confirmed", { assignedToId: null, assignedTechnicianId: 12, closedAt: "2026-12-01 08:00:00" });
    const result = await ownExternal({ dateFrom: new Date("2026-12-01T00:00:00Z"), dateTo: new Date("2026-12-02T23:59:59Z") });
    expect(result).toMatchObject({ totalAssigned: 7, completed: 5, inProgress: 1, pending: 1,
      avgResolutionHours: 246, minResolutionHours: 2, maxResolutionHours: 730 });
  });
  it("keeps empty or unavailable database responses unchanged", async () => {
    memory.exec("DELETE FROM users; DELETE FROM technicians;");
    expect(await getTechnicianPerformance()).toEqual([]); expect(await getExternalTechnicianPerformance()).toEqual([]);
    port.db = null;
    expect(await getTechnicianPerformance()).toEqual([]); expect(await getExternalTechnicianPerformance()).toEqual([]); expect(await getDashboardStats()).toBeNull();
  });
});

describe("legacy dashboard completion classification through actual SQL", () => {
  beforeEach(() => {
    memory.exec("DELETE FROM tickets;");
    ticket(1, "closed", { priority: "critical", createdAt: "2026-12-01 00:00:00", closedAt: "2026-12-03 01:00:00" });
    ticket(2, "requester_confirmed", { priority: "critical", createdAt: "2026-12-01 00:00:00", closedAt: "2026-12-03 02:00:00" });
    ticket(3, "closed", { createdAt: "2026-11-30 00:00:00", closedAt: "2026-12-02 01:00:00" });
    ticket(4, "requester_confirmed", { createdAt: "2026-11-30 00:00:00", closedAt: "2026-12-02 02:00:00" });
    ticket(5, "in_progress", { priority: "critical", createdAt: "2026-11-30 00:00:00" });
    ticket(6, "pending_triage", { createdAt: "2026-12-03 08:00:00" });
    ticket(7, "under_inspection", { createdAt: "2026-12-01 00:00:00" });
    ticket(8, "repaired", { priority: "critical", createdAt: "2026-12-01 00:00:00" });
    ticket(9, "verified", { createdAt: "2026-12-03 08:30:00" });
    insert("purchase_orders", { id: 1, status: "pending_accounting" }); insert("purchase_orders", { id: 2, status: "pending_management" }); insert("purchase_orders", { id: 3, status: "approved" });
    insert("purchase_order_items", { id: 1, status: "delivered_to_warehouse", actualTotalCost: "12.50" });
    insert("purchase_order_items", { id: 2, status: "delivered_to_requester", actualTotalCost: "7.50" });
    insert("purchase_order_items", { id: 3, status: "purchased", actualTotalCost: "99.99" });
    insert("purchase_order_items", { id: 4, status: "pending_review", actualTotalCost: "333.00" });
  });
  it("excludes confirmed tickets from open/critical/SLA and counts their original closure date today", async () => {
    const result = await getDashboardStats();
    expect(result).toMatchObject({ openTickets: 5, closedToday: 2, criticalTickets: 2, slaBreaches: 3,
      pendingApprovals: 2, pendingPurchaseItems: 3, purchasedItems: 1, pendingTriage: 1, underInspection: 1,
      trend7: [0, 0, 0, 3, 4, 0, 2] });
    expect(Number(result!.totalMaintenanceCost)).toBe(20);
    expect(completedPredicates()).toHaveLength(4);
    expect(completedPredicates().every(query => query.params.includes("closed"))).toBe(true);
  });
  it("keeps every legacy statistic unchanged when closed tickets become requester-confirmed", async () => {
    memory.exec("UPDATE tickets SET status='closed' WHERE status='requester_confirmed'");
    const before = await getDashboardStats();
    memory.exec("UPDATE tickets SET status='requester_confirmed' WHERE id IN (2,4)");
    expect(await getDashboardStats()).toEqual(before);
  });
});
