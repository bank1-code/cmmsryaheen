import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { and, eq, inArray, like, ne, notInArray, or, sql, desc } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../../drizzle/schema";
import { TICKET_CLOSED_STATUSES } from "../../shared/ticketUiRules";
import { APP_ROLE, MAINTENANCE_RESPONSIBLE_DEPARTMENT, isItTeamRole, isTicketReporterRole } from "../../shared/roles";
import { readScopeChunks } from "../_core/authz/read-batch";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const f = vi.hoisted(() => ({ tickets: vi.fn(), history: vi.fn() }));
vi.mock("../_core/db", () => ({
  getTickets: f.tickets, getTicketHistoriesByTicketIds: f.history,
  getAllUsers: async () => [], getAllSites: async () => [],
}));
vi.mock("../services/translation/localizedMasterData", () => ({
  localizeNamedRecords: async (_kind: string, records: unknown[]) => records,
}));
import { router, protectedProcedure } from "../_core/trpc";
import { reportsRouter } from "../routers/reports/reports.router";
import { isRoleDeniedFromTickets } from "../routers/tickets/tickets.access";

// Execute the real SQL predicates and real list procedure with disposable SQLite.
// Extract declarations only so the environment/database module itself cannot load.
const dbPath = "server/_core/db/tickets.ts";
const dbAst = ts.createSourceFile(dbPath, readFileSync(dbPath, "utf8"), ts.ScriptTarget.Latest, true);
const routePath = "server/routers/tickets/tickets.router.ts";
const routeAst = ts.createSourceFile(routePath, readFileSync(routePath, "utf8"), ts.ScriptTarget.Latest, true);
function evaluate(code: string, scope: object) {
  return vm.runInNewContext(ts.transpileModule(`(${code.replace(/^export /, "")})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, scope);
}
function declaration(name: string) {
  const node = dbAst.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (!node) throw new Error(`Missing actual function ${name}`);
  return node.getText(dbAst);
}
let terminal = "", list = "";
function visitDb(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(dbAst) === "TERMINAL_TICKET_STATUSES") terminal = node.initializer!.getText(dbAst);
  ts.forEachChild(node, visitDb);
}
function visitRouter(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(routeAst) === "list") list = node.initializer.getText(routeAst);
  ts.forEachChild(node, visitRouter);
}
visitDb(dbAst); visitRouter(routeAst);
const scope: any = { ...schema, and, eq, inArray, like, ne, notInArray, or, sql, desc, MAINTENANCE_RESPONSIBLE_DEPARTMENT, TICKET_CLOSED_STATUSES };
scope.TERMINAL_TICKET_STATUSES = evaluate(terminal, {});
scope.openCondition = evaluate(declaration("openCondition"), scope);
const predicate = evaluate(declaration("buildTicketsWhere"), scope);
const realList = evaluate(list, {
  protectedProcedure, z, APP_ROLE, MAINTENANCE_RESPONSIBLE_DEPARTMENT, isItTeamRole, isTicketReporterRole, isRoleDeniedFromTickets,
  db: { getTickets: f.tickets }, localizeTicketDisplayRows: async (rows: unknown[]) => rows,
});
const api = router({ reports: reportsRouter, tickets: router({ list: realList }) });
const caller = (role: string | null = "owner", id = 7) => api.createCaller({
  req: {}, res: {}, user: role ? { id, role, isActive: 1, preferredLanguage: "ar" } : null,
} as any);
const dialect = new MySqlDialect();
let mem: InstanceType<typeof DatabaseSync>;
let historyQueries: Array<{ sql: string; params: any[] }>;
function rows(filters?: any) {
  const where = predicate(filters);
  const query = dialect.sqlToQuery(sql`SELECT * FROM ${schema.tickets} ${where ? sql`WHERE ${where}` : sql``} ORDER BY ${schema.tickets.id}`);
  return mem.prepare(query.sql).all(...query.params as any[]);
}
const bulkHistories = evaluate(declaration("getTicketHistoriesByTicketIds"), {
  ...scope, readScopeChunks,
  getDb: async () => ({ select: () => {
    let where: any;
    const chain: any = {
      from: () => chain,
      where: (value: any) => { where = value; return chain; },
      orderBy: (...order: any[]) => {
        const query = dialect.sqlToQuery(sql`SELECT * FROM ${schema.ticketStatusHistory} WHERE ${where} ORDER BY ${sql.join(order, sql`, `)}`);
        historyQueries.push(query);
        return Promise.resolve(mem.prepare(query.sql).all(...query.params as any[]));
      },
    };
    return chain;
  } }),
});
function insert(id: number, status: string, reportedById = 7, createdAt = "2026-12-01T08:00:00Z", closedAt: string | null = null) {
  mem.prepare("INSERT INTO tickets(id,status,reportedById,assignedToId,siteId,sectionId,title,ticketNumber,createdAt,closedAt,priority,category) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, status, reportedById, 7, 1, 11, `UAT ${id}`, `MT-${id}`, createdAt, closedAt, "medium", "general");
}
beforeEach(() => {
  vi.clearAllMocks();
  mem = new DatabaseSync(":memory:");
  historyQueries = [];
  mem.exec(`CREATE TABLE tickets(id INTEGER,status TEXT,reportedById INTEGER,assignedToId INTEGER,assignedTechnicianId INTEGER,sourceTaskId INTEGER,
    siteId INTEGER,sectionId INTEGER,maintenanceResponsibleDepartment TEXT,maintenanceResponsibleManagerId INTEGER,
    title TEXT,titleAr TEXT,titleEn TEXT,titleUr TEXT,ticketNumber TEXT,createdAt TEXT,closedAt TEXT,priority TEXT,category TEXT,categoryId INTEGER);
    CREATE TABLE ticket_status_history(id INTEGER,ticketId INTEGER,fromStatus TEXT,toStatus TEXT,createdAt TEXT,changedById INTEGER);
    CREATE TABLE ticket_items(id INTEGER,ticketId INTEGER,assignedToId INTEGER,assignedTechnicianId INTEGER,responsibleDepartment TEXT,responsibleManagerId INTEGER);
    CREATE TABLE ticket_departments(id INTEGER,ticketId INTEGER,department TEXT,responsibleManagerId INTEGER);
    CREATE TABLE ticket_tasks(id INTEGER,ticketId INTEGER); CREATE TABLE ticket_task_assignees(taskId INTEGER,userId INTEGER);`);
  insert(1, "pending_triage"); insert(2, "work_approved"); insert(3, "department_planning", 8);
  for (let id = 4; id <= 9; id++) insert(id, "requester_confirmed", id === 9 ? 8 : 7, "2026-12-01T08:00:00Z", "2026-12-01T12:00:00Z");
  f.tickets.mockImplementation(async filters => rows(filters));
  f.history.mockImplementation(bulkHistories);
});
afterEach(() => mem.close());

describe("open/closed list SQL and report parity", () => {
  it("matches the observed nine-ticket closed/open split without changing raw statuses", async () => {
    const open = await caller().tickets.list({ status: "open" });
    const closed = await caller().tickets.list({ status: "closed" });
    expect(open.map((r: any) => r.id)).toEqual([1, 2, 3]);
    expect(closed.map((r: any) => r.id)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(closed.every((r: any) => r.status === "requester_confirmed")).toBe(true);
    const report = await caller().reports.maintenanceCycleReport({ status: "closed" });
    expect(report.tickets.map(r => r.ticketId)).toEqual(closed.map((r: any) => r.id));
    expect(report.total).toBe(6); expect(report.closedCount).toBe(6);
    expect(report.avgTotalHours).toBe(4);
  });
  it("includes classic closed records, excludes terminal legacy records from open, and preserves exact filters", async () => {
    insert(10, "closed"); insert(11, "cancelled"); insert(12, "rejected"); insert(13, "verified");
    expect(rows({ status: "closed" }).map(r => r.id)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(rows({ status: "open" }).map(r => r.id)).toEqual([1, 2, 3, 13]);
    expect(rows({ status: "requester_confirmed" }).map(r => r.id)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(rows({ status: "work_approved" }).map(r => r.id)).toEqual([2]);
    const report = await caller().reports.maintenanceCycleReport({ status: "open" });
    expect(report.tickets.map(r => r.ticketId)).toEqual([1, 2, 3, 13]);
    expect(report.closedCount).toBe(0);
  });
  it("intersects open/closed SQL with the unchanged reporter scope", async () => {
    expect((await caller("operator").tickets.list({ status: "open" })).map((r: any) => r.id)).toEqual([1, 2]);
    expect((await caller("operator").tickets.list({ status: "closed" })).map((r: any) => r.id)).toEqual([4, 5, 6, 7, 8]);
    expect((await caller("operator", 8).tickets.list({ status: "closed" })).map((r: any) => r.id)).toEqual([9]);
    expect((await caller("operator", 99).tickets.list({ status: "closed" }))).toEqual([]);
  });
  it("keeps report authentication and denied role boundaries before loading rows", async () => {
    await expect(caller(null).reports.maintenanceCycleReport({ status: "closed" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller("technician").reports.maintenanceCycleReport({ status: "closed" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("warehouse").reports.maintenanceCycleReport({ status: "closed" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.tickets).not.toHaveBeenCalled(); expect(f.history).not.toHaveBeenCalled();
  });
  it("retains creation date/id filters and closedAt timing, reading only selected histories", async () => {
    insert(10, "closed", 7, "2026-11-01T08:00:00Z", "2026-12-01T12:00:00Z");
    mem.exec("INSERT INTO ticket_status_history VALUES(1,4,'assigned','in_progress','2026-12-01T08:00:00Z',7),(2,4,'in_progress','closed','2026-12-01T12:00:00Z',7),(3,4,'closed','requester_confirmed','2026-12-05T12:00:00Z',7),(4,10,'new','in_progress','2026-11-01T08:00:00Z',7)");
    const result = await caller().reports.maintenanceCycleReport({ status: "closed", ticketId: 4, dateFrom: "2026-12-01", dateTo: "2026-12-01" });
    expect(result.tickets.map(r => r.ticketId)).toEqual([4]);
    expect(result.tickets[0].totalHours).toBe(4);
    expect(result.tickets[0].phases.map(p => p.durationHours)).toEqual([4, null, null]);
    expect(f.history).toHaveBeenCalledWith([4]);
    expect(historyQueries).toHaveLength(1);
    expect(historyQueries[0].params).toEqual([4]);
  });
  it("does not load histories for an empty filtered report", async () => {
    const result = await caller().reports.maintenanceCycleReport({ status: "closed", ticketId: 999 });
    expect(result.total).toBe(0); expect(historyQueries).toHaveLength(0);
  });
  it("bounds 1200 history parents to three queries, deduplicates IDs, and never loads a foreign parent", async () => {
    mem.exec("INSERT INTO ticket_status_history VALUES(1,4,'new','closed','2026-12-01T12:00:00Z',7),(2,9999,'new','closed','2026-12-01T12:00:00Z',7)");
    const ids = Array.from({ length: 1200 }, (_, index) => index + 1);
    const result = await bulkHistories([...ids, 4, 4]);
    expect(result.map((r: any) => r.ticketId)).toEqual([4]);
    expect(historyQueries.map(q => q.params.length)).toEqual([500, 500, 200]);
    expect(historyQueries.flatMap(q => q.params)).not.toContain(9999);
  });
});
