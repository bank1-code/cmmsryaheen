import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { loadSeniorLinkedPurchaseReadScope, type SeniorLinkedPurchaseDatabase } from "../_core/authz/senior-linked-purchase-read";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const senior = { id: 7, role: "senior_management", isActive: 1 };
let memory: any, database: SeniorLinkedPurchaseDatabase;
let queries: Array<{ sql: string; params: unknown[] }>;
let failAt: RegExp | undefined, invalidResultAt: RegExp | undefined;
const infrastructureFailure = new Error("isolated infrastructure failure");
beforeEach(() => {
  memory = new DatabaseSync(":memory:");
  memory.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,isActive INTEGER);"
    + "CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY,status TEXT,requestedById INTEGER);"
    + "CREATE TABLE purchase_order_items(id INTEGER PRIMARY KEY,purchaseOrderId INTEGER,delegateId INTEGER,status TEXT);"
    + "CREATE TABLE delegate_pricing_bundles(id INTEGER PRIMARY KEY,status TEXT,snapshotJson TEXT);"
    + "CREATE TABLE delegate_pricing_bundle_items(id INTEGER PRIMARY KEY,bundleId INTEGER,purchaseOrderItemId INTEGER,removedAt TEXT);"
    + "INSERT INTO users VALUES(7,'senior_management',1)");
  queries = []; failAt = undefined; invalidResultAt = undefined;
  const dialect = new MySqlDialect();
  database = { execute: async (statement: SQL) => {
    const compiled = dialect.sqlToQuery(statement);
    queries.push(compiled);
    if (!/^\s*SELECT\b/i.test(compiled.sql)) throw Error("Linked purchase reads must never write");
    if (failAt?.test(compiled.sql)) throw infrastructureFailure;
    if (invalidResultAt?.test(compiled.sql)) return [{}, []];
    if (compiled.sql.includes("information_schema.TABLES")) return [
      memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('delegate_pricing_bundles','delegate_pricing_bundle_items')").all(), [],
    ];
    return [memory.prepare(compiled.sql).all(...compiled.params), []];
  } };
});
afterEach(() => memory.close());
function order(id = 10, status = "pending_accounting", requestedById = 99) {
  memory.prepare("INSERT INTO purchase_orders VALUES(?,?,?)").run(id, status, requestedById);
}
function item(id = 100, purchaseOrderId = 10, status = "estimated", delegateId: number | null = null) {
  memory.prepare("INSERT INTO purchase_order_items VALUES(?,?,?,?)").run(id, purchaseOrderId, delegateId, status);
}
function bundle(id = 1, members: Array<{ id: number; purchaseOrderId: number }> = [{ id: 100, purchaseOrderId: 10 }], status = "archived") {
  memory.prepare("INSERT INTO delegate_pricing_bundles VALUES(?,?,?)").run(id, status, JSON.stringify({ rows: members }));
  for (const member of members)
    memory.prepare("INSERT INTO delegate_pricing_bundle_items(bundleId,purchaseOrderItemId) VALUES(?,?)").run(id, member.id);
}
const load = (ids: number[] = [10], pricingBundlesEnabled = true, actor = senior) =>
  loadSeniorLinkedPurchaseReadScope(database, actor, ids, { pricingBundlesEnabled });
const entries = (scope: Map<number, Set<number>>) => Array.from(scope, ([id, items]) => [id, [...items].sort((a,b) => a-b)])
  .sort((a,b) => Number(a[0]) - Number(b[0]));
function snapshot(value: unknown, id = 1) {
  memory.prepare("UPDATE delegate_pricing_bundles SET snapshotJson=? WHERE id=?").run(typeof value === "string" ? value : JSON.stringify(value), id);
}

describe("Explicit senior linked purchase read identity", () => {
  it.each(["accountant", "executive_director", "admin", "owner", "observer", "warehouse", "delegate"])("denies %s without querying data", async role => {
    await expect(load([10], true, { ...senior, role })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries).toEqual([]);
  });
  it.each([0, null, undefined, true])("denies supplied inactive/invalid activity %s", async isActive => {
    await expect(loadSeniorLinkedPurchaseReadScope(database, { ...senior, isActive }, [10])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries).toEqual([]);
  });
  it.each([
    "UPDATE users SET role='admin' WHERE id=7",
    "UPDATE users SET role='accountant' WHERE id=7",
    "UPDATE users SET isActive=0 WHERE id=7",
    "UPDATE users SET isActive=NULL WHERE id=7",
    "DELETE FROM users WHERE id=7",
  ])("rechecks the current user before source reads: %s", async mutation => {
    memory.exec(mutation);
    await expect(load()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toContain("FROM users");
  });
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects invalid parent ID %s", async id => {
    await expect(load([id])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(queries).toEqual([]);
  });
  it("checks the current identity once even when no parents are requested", async () => {
    expect(entries(await load([]))).toEqual([]);
    expect(queries).toHaveLength(1);
  });
});

describe("Linked supply source retains the existing SQL predicate", () => {
  it("permits foreign parents only when requested and returns eligible item IDs alone", async () => {
    order(); item(100, 10, "pending", 50); item(101, 10, "estimated", 51); item(102, 10, "purchased", 0);
    order(20); item(200, 20, "pending", 52);
    expect(entries(await load([10], false))).toEqual([[10, [100, 101, 102]]]);
    expect(entries(await load([20, 10, 20], false))).toEqual([[10, [100, 101, 102]], [20, [200]]]);
  });
  it.each(["delivered_to_warehouse", "delivered_to_requester", "rejected", "cancelled", "needs_item_revision", "purchase_cancelled"])("excludes terminal item %s", async status => {
    order(); item(100, 10, status, 50);
    expect(entries(await load([10], false))).toEqual([]);
  });
  it.each(["pending", "pending_review", "estimated", "approved", "funded", "purchased"])("retains active item %s", async status => {
    order(); item(100, 10, status, 50);
    expect(entries(await load([10], false))).toEqual([[10, [100]]]);
  });
  it.each(["pending_review", "pending_estimate", "pending_accounting", "pending_management", "approved", "closed"])("does not add a parent stage restriction for %s", async status => {
    order(10, status); item(100, 10, "pending", 50);
    expect(entries(await load([10], false))).toEqual([[10, [100]]]);
  });
  it("excludes drafts, unassigned items, missing parents and SQL NULL statuses", async () => {
    order(10, "draft"); item(100, 10, "pending", 50);
    order(20); item(200, 20);
    item(300, 30, "pending", 50);
    order(40); item(400, 40, "pending", 50); memory.exec("UPDATE purchase_order_items SET status=NULL WHERE id=400");
    expect(entries(await load([10,20,30,40], false))).toEqual([]);
  });
  it("does not access optional tables when the explicit bundle option is disabled", async () => {
    memory.exec("DROP TABLE delegate_pricing_bundle_items; DROP TABLE delegate_pricing_bundles");
    order(); item(100, 10, "pending", 50);
    expect(entries(await load([10], false))).toEqual([[10, [100]]]);
    expect(queries).toHaveLength(2);
    expect(queries.some(query => /information_schema|delegate_pricing/.test(query.sql))).toBe(false);
  });
});

describe("Linked DPB source proves complete saved and frozen membership", () => {
  it.each(["sent", "archived"])("reads a valid %s bundle without broadening to a sibling", async status => {
    order(); item(); item(101);
    bundle(1, undefined, status);
    expect(entries(await load())).toEqual([[10, [100]]]);
  });
  it.each(["open", "draft", "cancelled", "rejected"])("does not read unsent bundle %s", async status => {
    order(); item(); bundle(1, undefined, status);
    expect(entries(await load())).toEqual([]);
  });
  it("requires the explicit feature option; default does not inspect DPB tables", async () => {
    order(); item(); bundle();
    expect(entries(await loadSeniorLinkedPurchaseReadScope(database, senior, [10]))).toEqual([]);
    expect(queries).toHaveLength(2);
  });
  it.each(["delegate_pricing_bundles", "delegate_pricing_bundle_items"])("tolerates absent optional table %s while preserving supply scope", async table => {
    order(); item(100, 10, "pending", 50); memory.exec("DROP TABLE " + table);
    expect(entries(await load())).toEqual([[10, [100]]]);
    expect(queries).toHaveLength(3);
  });
  it.each([
    ["invalid JSON", "{"],
    ["null", null],
    ["missing rows", {}],
    ["empty rows", { rows: [] }],
    ["non-array rows", { rows: {} }],
    ["forged parent", { rows: [{ id: 100, purchaseOrderId: 999 }] }],
    ["forged item", { rows: [{ id: 999, purchaseOrderId: 10 }] }],
    ["string identity", { rows: [{ id: "100", purchaseOrderId: 10 }] }],
    ["duplicate item", { rows: [{ id: 100, purchaseOrderId: 10 }, { id: 100, purchaseOrderId: 10 }] }],
    ["foreign extra snapshot member", { rows: [{ id: 100, purchaseOrderId: 10 }, { id: 200, purchaseOrderId: 20 }] }],
  ])("rejects %s without trusting JSON to grant a parent", async (_name, value) => {
    order(); item(); bundle(); snapshot(value);
    expect(entries(await load())).toEqual([]);
  });
  it.each([
    "UPDATE delegate_pricing_bundle_items SET removedAt='2026-11-30'",
    "UPDATE delegate_pricing_bundle_items SET purchaseOrderItemId=999",
    "DELETE FROM purchase_order_items",
    "DELETE FROM purchase_orders",
    "UPDATE purchase_order_items SET purchaseOrderId=999",
    "INSERT INTO delegate_pricing_bundle_items(bundleId,purchaseOrderItemId) VALUES(1,100)",
  ])("denies a missing, removed, moved or duplicate actual source: %s", async mutation => {
    order(); item(); bundle(); memory.exec(mutation);
    expect(entries(await load())).toEqual([]);
  });
  it("validates members and parents outside the requested list, then returns only requested parents", async () => {
    order(); item(); order(20); item(200, 20); bundle(1, [{ id: 100, purchaseOrderId: 10 }, { id: 200, purchaseOrderId: 20 }]);
    expect(entries(await load([10]))).toEqual([[10, [100]]]);
    memory.exec("DELETE FROM purchase_orders WHERE id=20");
    expect(entries(await load([10]))).toEqual([]);
  });
  it("rejects the whole candidate bundle when an undisplayed sibling item is missing", async () => {
    order(); item(); order(20); item(200, 20); bundle(1, [{ id: 100, purchaseOrderId: 10 }, { id: 200, purchaseOrderId: 20 }]);
    memory.exec("DELETE FROM purchase_order_items WHERE id=200");
    expect(entries(await load([10]))).toEqual([]);
  });
  it("requires a saved membership even if JSON names an existing foreign item and parent", async () => {
    order(); item(); order(20); item(200, 20); bundle(); snapshot({ rows: [{ id: 200, purchaseOrderId: 20 }] });
    expect(entries(await load([20]))).toEqual([]);
    expect(entries(await load([10,20]))).toEqual([]);
  });
  it("keeps independent source decisions when another bundle is invalid", async () => {
    order(); item(); item(101); item(102, 10, "purchased", 50); bundle(); bundle(2, [{ id: 101, purchaseOrderId: 10 }]);
    snapshot("{", 2);
    expect(entries(await load())).toEqual([[10, [100, 102]]]);
  });
});

describe("Read-only, request-local and bounded SQL", () => {
  it.each([/FROM users/, /FROM purchase_order_items i JOIN/, /information_schema/, /SELECT id,snapshotJson/, /SELECT m\.bundleId/])("propagates infrastructure failures at %s", async expression => {
    order(); item(); bundle(); failAt = expression;
    await expect(load()).rejects.toBe(infrastructureFailure);
  });
  it.each([/FROM users/, /FROM purchase_order_items i JOIN/, /information_schema/, /SELECT id,snapshotJson/, /SELECT m\.bundleId/])("rejects malformed reader responses at %s", async expression => {
    order(); item(); bundle(); invalidResultAt = expression;
    await expect(load()).rejects.toThrow("تعذر قراءة نطاق طلب الشراء المرتبط");
  });
  it("rechecks source membership and user state in independent requests with fresh maps", async () => {
    order(); item(); bundle();
    const first = await load(); first.get(10)!.add(999);
    expect(entries(await load())).toEqual([[10, [100]]]);
    memory.exec("UPDATE delegate_pricing_bundle_items SET removedAt='2026-11-30'");
    expect(entries(await load())).toEqual([]);
    memory.exec("UPDATE users SET isActive=0 WHERE id=7");
    await expect(load()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries.filter(query => query.sql.includes("FROM users"))).toHaveLength(4);
  });
  it("deduplicates repeated parents and reads all bundle members without per-row queries", async () => {
    order();
    const members = Array.from({ length: 20 }, (_, index) => ({ id: 100 + index, purchaseOrderId: 10 }));
    for (const member of members) item(member.id);
    bundle(1, members);
    expect((await load(Array.from({ length: 1201 }, () => 10))).get(10)?.size).toBe(20);
    expect(queries).toHaveLength(6);
    expect(queries.every(query => /^\s*SELECT\b/i.test(query.sql))).toBe(true);
  });
  it("bounds source, bundle header and complete membership queries to 500 distinct IDs", async () => {
    for (let id = 1; id <= 1201; id++) {
      order(id); item(id, id); bundle(id, [{ id, purchaseOrderId: id }]);
    }
    const result = await load(Array.from({ length: 1201 }, (_, index) => index + 1));
    expect(result.size).toBe(1201);
    expect(queries).toHaveLength(14);
    expect(queries.filter(query => query.sql.includes("FROM users"))).toHaveLength(1);
    for (const query of queries) expect(query.params.length).toBeLessThanOrEqual(500);
    for (const expression of [/FROM purchase_order_items i JOIN/, /SELECT DISTINCT b.id/, /SELECT id,snapshotJson/, /SELECT m\.bundleId/])
      expect(queries.filter(query => expression.test(query.sql)).map(query => query.params.length)).toEqual([500,500,201]);
  });
});
