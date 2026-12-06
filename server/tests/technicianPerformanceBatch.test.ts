import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { getTableColumns, getTableName, and, count, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { users, tickets, centerCategories } from "../../drizzle/schema";
import { TICKET_CLOSED_STATUSES } from "../../shared/ticketUiRules";

const port = vi.hoisted(() => ({ db: null as any }));
vi.mock("../_core/db/client", () => ({ getDb: async () => port.db }));
vi.mock("../_core/env", () => ({ ENV: {} }));
import { getTechnicianPerformance } from "../_core/db/reports";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
let memory: any;
let queries: Array<{ sql: string; params: any[] }>;
const timestamp = (value: any) => value instanceof Date ? value.toISOString().slice(0, 19).replace("T", " ") : value;
function insert(table: string, value: Record<string, any>) {
  const fields = Object.keys(value);
  memory.prepare(`INSERT INTO ${table} (${fields.map(key => `\`${key}\``).join(",")}) VALUES (${fields.map(() => "?").join(",")})`)
    .run(...fields.map(field => timestamp(value[field])));
}
function tech(id: number, values = {}) {
  insert("users", { id, name: `Technician ${id}`, role: "technician", isActive: 1, email: `tech${id}@fixture.invalid`, phone: "0550000000", department: "صيانة", ...values });
}
function ticket(id: number, values: Record<string, any> = {}) {
  insert("tickets", { id, ticketNumber: `MT-FIXTURE-${id}`, assignedToId: 1, siteId: 1, sectionId: 11,
    status: "requester_confirmed", createdAt: "2026-12-01 00:00:00", closedAt: "2026-12-01 04:00:00",
    priority: "high", categoryId: 1, category: "Legacy", ...values });
}
// Frozen actual pre-refactor implementation provides an independent SQL oracle.
// It is test data, never imported by the application or pointed at live storage.
const legacySource = readFileSync("tools/runtime-uat-regressions/fixtures/technician-performance-before-batching.txt", "utf8");
function legacy(filters?: Parameters<typeof getTechnicianPerformance>[0]) {
  const run = vm.runInNewContext(ts.transpileModule(`(${legacySource.replace(/^export /, "")})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    Date, getDb: async () => port.db, users, tickets, centerCategories, and, count, eq, gte, inArray, lte, or, sql,
    closedTicketStatuses: Array.from(TICKET_CLOSED_STATUSES),
  });
  return run(filters);
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
  memory = new DatabaseSync(":memory:"); queries = [];
  for (const table of [users, tickets, centerCategories]) {
    const columns = Object.values(getTableColumns(table)) as any[];
    memory.exec(`CREATE TABLE \`${getTableName(table)}\` (${columns.map(column => `\`${column.name}\` ${column.name === "id" ? "INTEGER PRIMARY KEY" : ["number", "boolean"].includes(column.dataType) ? "NUMERIC" : "TEXT"}`).join(",")})`);
  }
  const driver = { query: async (config: string | { sql: string; rowsAsArray?: boolean }, params: any[] = []) => {
    const statement = typeof config === "string" ? config : config.sql;
    if (!/^\s*SELECT\b/i.test(statement)) throw Error("Only disposable report SELECTs allowed");
    const bound = params.map(timestamp); queries.push({ sql: statement, params: bound });
    const prepared = memory.prepare(statement);
    prepared.setReturnArrays(typeof config !== "string" && config.rowsAsArray === true);
    return [prepared.all(...bound), []];
  } };
  port.db = drizzle({ client: driver as any });
  tech(1, { name: "Ali Engineer" }); tech(2); tech(3, { isActive: 0 });
  tech(4, { name: "  مهندس كهرباء  " });
  insert("users", { id: 5, role: "warehouse", name: "Foreign non-technician" });
  insert("center_categories", { id: 1, name: "Electrical" }); insert("center_categories", { id: 2, name: "Plumbing" });
  ticket(1); ticket(2, { status: "closed", closedAt: "2026-12-01 08:00:00" });
  ticket(3, { status: "repaired", closedAt: null }); ticket(4, { status: "verified", closedAt: null });
  ticket(5, { status: "in_progress", closedAt: null }); ticket(6, { status: "pending_triage", closedAt: null });
  ticket(7, { createdAt: "2026-10-01 00:00:00", closedAt: "2026-12-02 00:00:00", categoryId: 2, priority: "critical" });
  ticket(8, { createdAt: "2026-12-03 23:59:59", closedAt: "2026-12-04 00:00:00" });
  ticket(9, { createdAt: "2026-11-30 23:59:59", closedAt: "2026-12-01 00:00:00", categoryId: null, category: "Legacy fallback" });
  ticket(10, { siteId: 2 }); ticket(11, { sectionId: 12 }); ticket(12, { assignedToId: 2, priority: "medium" });
  ticket(13, { assignedToId: 5 }); ticket(14, { assignedToId: null });
  ticket(15, { assignedToId: 4, categoryId: 2, priority: "low" });
  ticket(16, { status: "requester_confirmed", closedAt: null });
});
afterEach(() => { port.db = null; memory.close(); vi.useRealTimers(); });

describe("technician performance batching preserves the existing report", () => {
  it.each([
    undefined,
    { technicianName: "  ALI  " }, { technicianName: "مهندس" }, { technicianName: "no match" },
    { siteId: 1, sectionId: 11 }, { siteId: 999 },
    { dateFrom: new Date("2026-12-01T00:00:00Z"), dateTo: new Date("2026-12-03T23:59:59Z"), siteId: 1, sectionId: 11 },
    { dateFrom: new Date("2026-11-01T00:00:00Z"), dateTo: new Date("2026-11-30T23:59:59Z") },
  ])("matches every DTO field, scores, name/site/section and creation-versus-closure cohorts for %j", async filters => {
    const expected = await legacy(filters);
    queries = [];
    const actual = await getTechnicianPerformance(filters);
    expect(actual).toEqual(expected);
    expect(queries.length).toBe(actual.length ? 4 : 1);
    expect(actual.some(row => row.technician.id === 5)).toBe(false);
  });
  it("preserves month-end rollover windows and trend independence from the selected report period", async () => {
    vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
    const filters = { dateFrom: new Date("2026-11-01T00:00:00Z"), dateTo: new Date("2026-11-30T23:59:59Z") };
    const expected = await legacy(filters);
    expect(await getTechnicianPerformance(filters)).toEqual(expected);
    expect(expected.find((row: any) => row.technician.id === 1).monthlyTrend.some((month: any) => month.completed > 0)).toBe(true);
  });
  it("preserves technicians without activity, inactive technicians, stable ties and unchanged contact fields", async () => {
    memory.exec("DELETE FROM tickets");
    const result = await getTechnicianPerformance();
    expect(result.map(row => row.technician.id)).toEqual([1, 2, 3, 4]);
    expect(result.every(row => row.totalAssigned === 0 && row.performanceScore === 0 && row.pending === 0)).toBe(true);
    expect(result[0].technician).toMatchObject({ name: "Ali Engineer", email: "tech1@fixture.invalid", phone: "0550000000", department: "صيانة" });
  });
  it("rechecks each independent request and propagates read failures", async () => {
    const before = await getTechnicianPerformance({ technicianName: "Ali" });
    ticket(17, { status: "in_progress", closedAt: null });
    const after = await getTechnicianPerformance({ technicianName: "Ali" });
    expect(after[0].totalAssigned).toBe(before[0].totalAssigned + 1);
    expect(after[0].inProgress).toBe(before[0].inProgress + 1);
    port.db = { select: () => { throw new Error("isolated read failed"); } };
    await expect(getTechnicianPerformance()).rejects.toThrow("isolated read failed");
  });
  it("uses ten queries for 1200 technicians with every ID cohort bounded to 500", async () => {
    memory.exec("DELETE FROM users; DELETE FROM tickets");
    for (let id = 1; id <= 1200; id++) tech(id);
    ticket(1, { assignedToId: 1 }); ticket(2, { assignedToId: 500 }); ticket(3, { assignedToId: 501 }); ticket(4, { assignedToId: 1200 });
    const result = await getTechnicianPerformance();
    expect(result).toHaveLength(1200);
    expect(result.filter(row => row.totalAssigned > 0).map(row => row.technician.id)).toEqual([1, 500, 501, 1200]);
    expect(queries).toHaveLength(10);
    const cohorts = queries.filter(query => /from `tickets`/i.test(query.sql));
    expect(cohorts).toHaveLength(9);
    expect(cohorts.map(query => query.params.filter(value => typeof value === "number").length).sort((a, b) => a - b))
      .toEqual([200, 200, 200, 500, 500, 500, 500, 500, 500]);
  });
  it("keeps the existing empty and unavailable database responses", async () => {
    memory.exec("DELETE FROM users");
    expect(await getTechnicianPerformance()).toEqual([]);
    expect(queries).toHaveLength(1);
    port.db = null;
    expect(await getTechnicianPerformance()).toEqual([]);
  });
});
