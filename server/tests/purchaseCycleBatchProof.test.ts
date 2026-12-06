import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { inArray } from "drizzle-orm";
import { drizzle as proxyDrizzle } from "drizzle-orm/mysql-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { poPricingBatches } from "../../drizzle/schema";

const reads = vi.hoisted(() => ({
  orders: vi.fn(), users: vi.fn(), items: vi.fn(), tickets: vi.fn(), receipts: vi.fn(), batches: vi.fn(),
}));
vi.mock("../_core/db", () => ({
  getPurchaseOrders: reads.orders, getAllUsers: reads.users, getAllPOItems: reads.items,
  getTickets: reads.tickets, getAllWarehouseReceiptItemsMinimal: reads.receipts,
  getPOPricingBatchesForPOs: reads.batches,
}));
vi.mock("../services/translation/localizedMasterData", () => ({
  localizeNamedRecords: async (_: string, rows: unknown[]) => rows,
}));

import { router } from "../_core/trpc";
import { reportsRouter } from "../routers/reports/reports.router";
import { computePurchaseOrderPhases, purchaseItemFinancialEvidence } from "../services/reports/purchaseCyclePhases";

const api = router({ reports: reportsRouter });
const caller = (role: string | null = "owner", active = 1, projected = false) => api.createCaller({
  req: {}, res: {},
  user: role ? { id: 1, role: projected ? "admin" : role, isActive: active, preferredLanguage: "ar" } : null,
  authenticatedUser: role ? { id: 1, role, isActive: active, preferredLanguage: "ar" } : null,
} as any).reports;
const time = (minute: number) => new Date(Date.UTC(2026, 11, 6, 15, minute)).toISOString();
const order = (extra: any = {}) => ({
  id: 10, poNumber: "PR-2026-360473", status: "purchased", requestedById: 1,
  createdAt: time(0), reviewedAt: time(10), reviewedById: 9,
  accountingApprovedAt: null, accountingApprovedById: null,
  managementApprovedAt: time(30), managementApprovedById: 99, ...extra,
});
const item = (id: number, extra: any = {}) => ({
  id, purchaseOrderId: 10, itemName: `Manual item ${id}`, status: "purchased", quantity: 1, unit: "قطعة",
  catalogItemId: null, createdAt: time(0), updatedAt: time(55), estimatedUnitCost: "2", estimatedTotalCost: "2",
  reviewRole: "general_maintenance_manager", reviewedAt: time(10), reviewedById: 9,
  delegateId: 8, batchId: 101, purchasedAt: time(40), purchasedById: 8, ...extra,
});
const batch = (id = 101, extra: any = {}) => ({
  id, purchaseOrderId: 10, status: "approved", submittedAt: time(12),
  accountingApprovedAt: time(20), accountingApprovedById: 2,
  managementApprovedAt: time(30), managementApprovedById: 3, ...extra,
});
const users = [
  { id: 1, name: "Creator" }, { id: 2, name: "Actual accountant A" }, { id: 3, name: "Actual manager A" },
  { id: 4, name: "Actual accountant B" }, { id: 5, name: "Actual manager B" },
  { id: 8, name: "Delegate" }, { id: 9, name: "Actual reviewer" }, { id: 99, name: "Wrong summary actor" },
];
const phase = (phases: any[], name: string) => phases.find(p => p.phase === name)!;

beforeEach(() => {
  vi.resetAllMocks();
  reads.orders.mockResolvedValue([order()]); reads.users.mockResolvedValue(users);
  reads.items.mockResolvedValue([item(11), item(12, { status: "rejected", batchId: 102, purchasedAt: null })]);
  reads.tickets.mockResolvedValue([]); reads.receipts.mockResolvedValue([]);
  reads.batches.mockResolvedValue([batch(), batch(102, {
    status: "rejected", submittedAt: time(50), accountingApprovedAt: null, accountingApprovedById: null,
    managementApprovedAt: null, managementApprovedById: null,
  })]);
});

describe("purchase-cycle actual batch approval evidence (real RPC/guards, no live database)", () => {
  it("reports A's real approvals and average while rejected B never inherits them", async () => {
    const report = await caller().purchaseCycleReport();
    const po = report.pos[0], [a, b] = po.items;
    expect(phase(po.poPhases, "موافقة الحسابات")).toMatchObject({
      status: "مكتملة", endAt: new Date(time(20)), actor: "Actual accountant A",
      actors: [{ itemName: a.itemName, name: "Actual accountant A" }],
    });
    expect(phase(po.poPhases, "موافقة الإدارة")).toMatchObject({ endAt: new Date(time(30)), actor: "Actual manager A" });
    expect(phase(a.phases, "اعتماد الحسابات")).toMatchObject({
      startAt: new Date(time(12)), endAt: new Date(time(20)), durationHours: 0.1, status: "done", actor: "Actual accountant A",
    });
    expect(phase(a.phases, "اعتماد الشراء")).toMatchObject({ endAt: new Date(time(30)), actor: "Actual manager A" });
    expect(phase(b.phases, "اعتماد الحسابات")).toMatchObject({ endAt: null, durationHours: null, actor: null });
    expect(phase(b.phases, "اعتماد الشراء")).toMatchObject({ startAt: null, endAt: null, actor: null });
    expect(phase(report.phaseAvgs, "اعتماد الحسابات")).toMatchObject({ count: 1, avgHours: 0.1 });
    expect(JSON.stringify(po.poPhases)).not.toContain("Wrong summary actor");
  });

  it("does not complete an entire order or approve an unbatched routed sibling from a summary header", async () => {
    reads.orders.mockResolvedValue([order({ accountingApprovedAt: time(20), accountingApprovedById: 99 })]);
    reads.items.mockResolvedValue([item(11), item(12, { status: "pending", batchId: null, estimatedUnitCost: null, purchasedAt: null })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].poPhases, "موافقة الحسابات")).toMatchObject({ status: "قيد التنفيذ", endAt: null });
    expect(phase(report.pos[0].items[1].phases, "اعتماد الحسابات")).toMatchObject({ endAt: null, actor: null, status: "pending" });
    expect(phase(report.phaseAvgs, "اعتماد الحسابات")).toMatchObject({ count: 1 });
  });

  it("preserves legacy unbatched header timestamps and actors", async () => {
    reads.orders.mockResolvedValue([order({ accountingApprovedAt: time(20), accountingApprovedById: 2, managementApprovedById: 3 })]);
    reads.items.mockResolvedValue([item(11, { batchId: null, reviewRole: null, updatedAt: time(12) })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].poPhases, "موافقة الحسابات")).toMatchObject({ status: "مكتملة", endAt: new Date(time(20)), actor: "Actual accountant A" });
    expect(phase(report.pos[0].items[0].phases, "اعتماد الحسابات")).toMatchObject({ endAt: new Date(time(20)), durationHours: 0.1 });
  });

  it.each([{ rows: [] }, { rows: [batch(101, { purchaseOrderId: 77 })] }])("keeps a missing/foreign batch unknown without borrowing a header (%j)", async ({ rows }) => {
    reads.orders.mockResolvedValue([order({ accountingApprovedAt: time(20), accountingApprovedById: 99 })]);
    reads.items.mockResolvedValue([item(11)]); reads.batches.mockResolvedValue(rows);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].items[0].phases, "اعتماد الحسابات")).toMatchObject({ endAt: null, durationHours: null, actor: null });
    expect(phase(report.pos[0].items[0].phases, "اعتماد الشراء")).toMatchObject({ endAt: null, actor: null });
    expect(phase(report.phaseAvgs, "اعتماد الحسابات")).toMatchObject({ count: 0, avgHours: null });
    expect(phase(report.pos[0].poPhases, "موافقة الحسابات").status).not.toBe("مكتملة");
  });

  it.each([null, "invalid-date"])("never invents missing accounting time from a later management approval (%s)", async accountingApprovedAt => {
    reads.items.mockResolvedValue([item(11)]);
    reads.batches.mockResolvedValue([batch(101, { accountingApprovedAt })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].items[0].phases, "اعتماد الحسابات")).toMatchObject({ endAt: null, durationHours: null });
    expect(phase(report.pos[0].items[0].phases, "اعتماد الشراء")).toMatchObject({ startAt: null, endAt: new Date(time(30)), durationHours: null });
    expect(phase(report.pos[0].poPhases, "موافقة الحسابات").status).not.toBe("مكتملة");
    expect(phase(report.phaseAvgs, "اعتماد الحسابات").count).toBe(0);
  });

  it("keeps distinct batch actors and completion times across items, including a later-rejected approval", async () => {
    reads.items.mockResolvedValue([item(11), item(12, { batchId: 102, status: "rejected", purchasedAt: null })]);
    reads.batches.mockResolvedValue([batch(), batch(102, {
      status: "rejected", accountingApprovedAt: time(25), accountingApprovedById: 4,
      managementApprovedAt: null, managementApprovedById: null,
    })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].poPhases, "موافقة الحسابات")).toMatchObject({
      endAt: new Date(time(25)), actors: [{ itemName: "Manual item 11", name: "Actual accountant A" }, { itemName: "Manual item 12", name: "Actual accountant B" }],
    });
    expect(phase(report.pos[0].poPhases, "موافقة الإدارة")).toMatchObject({ endAt: new Date(time(30)), actor: "Actual manager A" });
    expect(phase(report.pos[0].items[1].phases, "اعتماد الحسابات").actor).toBe("Actual accountant B");
    expect(phase(report.phaseAvgs, "اعتماد الحسابات").count).toBe(2);
  });

  it("preserves actors for two fully approved batches without substituting a summary actor", async () => {
    reads.items.mockResolvedValue([item(11), item(12, { batchId: 102 })]);
    reads.batches.mockResolvedValue([batch(), batch(102, { accountingApprovedAt: time(25), accountingApprovedById: 4, managementApprovedAt: time(35), managementApprovedById: 5 })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].poPhases, "موافقة الإدارة")).toMatchObject({
      endAt: new Date(time(35)), actor: "Actual manager A، Actual manager B",
      actors: [{ itemName: "Manual item 11", name: "Actual manager A" }, { itemName: "Manual item 12", name: "Actual manager B" }],
    });
  });

  it("counts genuine approval intervals rounded to zero instead of dropping the item", async () => {
    reads.items.mockResolvedValue([item(11)]);
    reads.batches.mockResolvedValue([batch(101, { submittedAt: time(19), accountingApprovedAt: time(20) })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.phaseAvgs, "اعتماد الحسابات")).toMatchObject({ count: 1, avgHours: 0 });
  });

  it("leaves invalid negative intervals unknown without losing the recorded approval", async () => {
    reads.items.mockResolvedValue([item(11)]);
    reads.batches.mockResolvedValue([batch(101, { submittedAt: time(40) })]);
    const report = await caller().purchaseCycleReport();
    expect(phase(report.pos[0].items[0].phases, "اعتماد الحسابات")).toMatchObject({ endAt: new Date(time(20)), durationHours: null, status: "done" });
    expect(phase(report.phaseAvgs, "اعتماد الحسابات").count).toBe(0);
  });

  it("loads only displayed order batch proofs once after date/PO filters", async () => {
    reads.orders.mockResolvedValue([order(), order({ id: 20, createdAt: "2026-10-01T15:00:00Z" })]);
    await caller().purchaseCycleReport({ poId: 10, dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    expect(reads.batches).toHaveBeenCalledTimes(1); expect(reads.batches).toHaveBeenCalledWith([10]);
    for (const read of [reads.orders, reads.users, reads.items, reads.tickets, reads.receipts]) expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not query batches when filters match no orders", async () => {
    const report = await caller().purchaseCycleReport({ poId: 404 });
    expect(report.total).toBe(0); expect(reads.batches).not.toHaveBeenCalled();
  });

  it("propagates unavailable approval evidence instead of silently returning a misleading report", async () => {
    reads.batches.mockRejectedValue(new Error("Approval evidence unavailable"));
    await expect(caller().purchaseCycleReport()).rejects.toThrow("Approval evidence unavailable");
  });

  it.each([[null, 1, false], ["technician", 1, false], ["gate_security", 1, true], ["warehouse", 1, true]])("preserves existing role boundaries before all reads (%s)", async (role, active, projected) => {
    await expect(caller(role as string | null, active as number, projected as boolean).purchaseCycleReport()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "UNAUTHORIZED" });
    for (const read of Object.values(reads)) expect(read).not.toHaveBeenCalled();
  });

  it("bounds actual SQL approval reads to 500 IDs and avoids a query per order/item", async () => {
    const sourcePath = "server/_core/db/purchase.ts";
    const ast = ts.createSourceFile(sourcePath, readFileSync(sourcePath, "utf8"), ts.ScriptTarget.Latest, true);
    const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "getPOPricingBatchesForPOs")!;
    const code = ts.transpileModule(`(${node.getText(ast).replace(/^export /, "")})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const queries: { sql: string; params: unknown[] }[] = [];
    const sqlDb = proxyDrizzle(async (sql, params) => { queries.push({ sql, params }); return { rows: [] }; });
    const realLoader = vm.runInNewContext(code, { getDb: async () => sqlDb, poPricingBatches, inArray });
    reads.batches.mockImplementation(realLoader);
    const orders = Array.from({ length: 1001 }, (_, index) => order({ id: index + 1 }));
    reads.orders.mockResolvedValue(orders);
    reads.items.mockResolvedValue(orders.flatMap(po => [item(po.id * 2, { purchaseOrderId: po.id }), item(po.id * 2 + 1, { purchaseOrderId: po.id })]));
    const report = await caller().purchaseCycleReport();
    expect(report.total).toBe(1001); expect(reads.batches).toHaveBeenCalledTimes(1);
    expect(queries.map(query => query.params.length)).toEqual([500, 500, 1]);
    expect(queries.flatMap(query => query.params)).toEqual(orders.map(po => po.id));
    expect(queries.every(query => /^select /i.test(query.sql) && query.sql.includes("po_pricing_batches"))).toBe(true);
    for (const read of [reads.orders, reads.users, reads.items, reads.tickets, reads.receipts]) expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("financial evidence aggregation edge cases", () => {
  it("refuses even a matching batch ID when the item belongs to another PO", () => {
    const proof = purchaseItemFinancialEvidence(order(), item(11, { purchaseOrderId: 20 }), new Map([[101, batch()]]), new Map(users.map(user => [user.id, user.name])));
    expect(proof).toMatchObject({ source: "missing", accountingApprovedAt: null, managementApprovedAt: null });
  });
  it.each([{ items: [] }, { items: [item(11, { status: "rejected" })] }, { items: [item(11, { status: "cancelled" })] }])("never completes financial stages vacuously with no eligible items (%j)", ({ items }) => {
    const evidence = items.map(row => purchaseItemFinancialEvidence(order(), row, new Map(), new Map()));
    const phases = computePurchaseOrderPhases(order(), { requestedBy: "Creator", itemFinancialEvidence: evidence });
    expect(phases.slice(2).every(phase => phase.status !== "مكتملة" && phase.endAt === null)).toBe(true);
  });
});
