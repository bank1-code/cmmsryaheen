import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite"
) as typeof import("node:sqlite");
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "../_core/trpc";
import { businessRpcAllowed } from "../../shared/business-role-policy";

const state = vi.hoisted(() => ({
  scope: new Map<number, Set<number>>(),
  replacements: [] as any[],
  fail: null as Error | null,
  calls: 0,
}));
vi.mock("../_core/authz/senior-linked-purchase-read", () => ({
  loadSeniorLinkedPurchaseReadScope: vi.fn(async () => {
    state.calls++;
    if (state.fail) throw state.fail;
    return new Map([...state.scope].map(([id, items]) => [id, new Set(items)]));
  }),
}));
vi.mock("../supplier-return-followup/runtime", () => ({
  readSeniorSupplierReturnPurchaseItems: vi.fn(async () => state.replacements),
}));
vi.mock("../_core/db", () => ({
  getDb: vi.fn(async () => database),
  getPurchaseOrderById: vi.fn(async (id: number) =>
    id === 1 ? { id: 1, status: "pending_accounting", requestedById: 99 } : null
  ),
}));
vi.mock("../_core/authz/guard", () => ({
  createPurchaseOrderReadScope: vi.fn(async () => ({
    assert: () => {
      throw new TRPCError({ code: "FORBIDDEN" });
    },
    hasLimitedItemScope: () => false,
  })),
}));
vi.mock("../services/purchase-specifications", () => ({
  canReadSeniorSpecificationPhoto: vi.fn(async () => false),
}));
import { mediaAccessPort } from "../_core/authz/media-access";
import {
  readSeniorLinkedPurchaseOrder,
  canReadSeniorLinkedPurchasePhoto,
} from "../services/purchase/senior-linked-read";

const senior = { id: 7, role: "senior_management", isActive: 1 };
let memory: DatabaseSync, database: any, queries: any[];
beforeEach(() => {
  state.scope = new Map([[1, new Set([101])]]);
  state.replacements = [];
  state.fail = null;
  state.calls = 0;
  queries = [];
  memory = new DatabaseSync(":memory:");
  memory.exec(`CREATE TABLE users(id INTEGER,name TEXT);
    CREATE TABLE purchase_orders(id INTEGER,poNumber TEXT,status TEXT,requestedById INTEGER,createdAt TEXT,submittedAt TEXT,siteId INTEGER,sectionId INTEGER,assetId INTEGER,notes TEXT,totalEstimatedCost TEXT,accountingSignatureSnapshot TEXT);
    CREATE TABLE sites(id INTEGER,name TEXT,nameEn TEXT,nameUr TEXT);
    CREATE TABLE sections(id INTEGER,name TEXT,nameEn TEXT,nameUr TEXT,siteId INTEGER);
    CREATE TABLE assets(id INTEGER,name TEXT);
    CREATE TABLE purchase_order_items(id INTEGER,purchaseOrderId INTEGER,itemName TEXT,itemName_ar TEXT,itemName_en TEXT,itemName_ur TEXT,description TEXT,description_ar TEXT,description_en TEXT,description_ur TEXT,notes TEXT,notes_ar TEXT,notes_en TEXT,notes_ur TEXT,quantity INTEGER,unit TEXT,status TEXT,requiredDate TEXT,estimatedUnitCost TEXT,estimatedTotalCost TEXT,actualUnitCost TEXT,actualTotalCost TEXT,supplierName TEXT,supplierInvoiceNumber TEXT,photoUrl TEXT,invoicePhotoUrl TEXT,purchasedPhotoUrl TEXT,warehousePhotoUrl TEXT,delegateId INTEGER,siteId INTEGER,sectionId INTEGER,assetId INTEGER,reviewerSignatureSnapshot TEXT);
    INSERT INTO users VALUES(99,'Requester'),(8,'Delegate');
    INSERT INTO sites VALUES(1,'الموقع','Site','مقام');
    INSERT INTO sections VALUES(1,'القسم','Section','شعبہ',1);
    INSERT INTO assets VALUES(1,'Asset');
    INSERT INTO purchase_orders VALUES(1,'PR-1','pending_accounting',99,'2026-11-30 08:00:00','2026-11-30 08:10:00',1,1,1,'HIDDEN HEADER','9999','SECRET SIGNATURE');
    INSERT INTO purchase_orders VALUES(2,'PR-2','pending_review',99,'2026-11-30 08:00:00',NULL,1,1,1,'OTHER HEADER','999','OTHER SIGNATURE');
    INSERT INTO purchase_order_items(id,purchaseOrderId,itemName,itemName_ar,itemName_en,itemName_ur,description,description_en,quantity,unit,status,estimatedUnitCost,estimatedTotalCost,photoUrl,invoicePhotoUrl,delegateId,notes,notes_en,reviewerSignatureSnapshot)
      VALUES(101,1,'مصباح','مصباح','Lamp','لیمپ','الوصف','Description',2,'قطعة','estimated','10.00','20.00','cmms/line-101.webp','cmms/invoice-101.webp',8,'ملاحظات','Notes','SECRET ITEM SIGNATURE'),
      (102,1,'HIDDEN SIBLING',NULL,NULL,NULL,NULL,NULL,9,'piece','pending',NULL,NULL,'cmms/hidden.webp',NULL,NULL,NULL,NULL,'HIDDEN SIBLING SIGNATURE'),
      (201,2,'OTHER PARENT',NULL,NULL,NULL,NULL,NULL,1,'piece','pending',NULL,NULL,'cmms/other.webp',NULL,NULL,NULL,NULL,NULL);`);
  const dialect = new MySqlDialect();
  database = {
    execute: async (statement: any) => {
      const query = dialect.sqlToQuery(statement);
      queries.push(query);
      return [memory.prepare(query.sql).all(...(query.params as any[]))];
    },
  };
});
afterEach(() => memory.close());

describe("senior linked purchase projection", () => {
  it("returns only source lines and their own facts, without hidden headers, siblings, signatures or PDF grants", async () => {
    const value = await readSeniorLinkedPurchaseOrder(
      database,
      senior,
      1,
      "en"
    );
    expect(value).toMatchObject({
      id: 1,
      poNumber: "PR-1",
      status: "pending_accounting",
      readOnly: true,
      requestedByName: "Requester",
    });
    expect(value.items.map(i => i.id)).toEqual([101]);
    expect(value.items[0]).toMatchObject({
      itemName_en: "Lamp",
      quantity: 2,
      estimatedTotalCost: "20.00",
      siteName: "Site",
      sectionName: "Section",
      notes: "Notes",
    });
    expect(JSON.stringify(value)).not.toMatch(
      /HIDDEN|SECRET|pdfAllowed|custodyAmount|Signature/
    );
    expect(queries).toHaveLength(2);
    expect(
      queries.every(
        q =>
          /^SELECT\b/i.test(q.sql.trim()) &&
          !/FOR UPDATE|\bUPDATE\b|\bINSERT\b/i.test(q.sql)
      )
    ).toBe(true);
  });
  it.each(["ar", "ur"])("uses stored master names for %s", async language => {
    const value = await readSeniorLinkedPurchaseOrder(
      database,
      senior,
      1,
      language
    );
    expect(value.items[0].siteName).toBe(language === "ar" ? "الموقع" : "مقام");
  });
  it.each([
    "owner",
    "admin",
    "accountant",
    "warehouse",
    "executive_director",
    "delegate",
    "technician",
  ])("does not grant this dedicated endpoint to %s", async role => {
    await expect(
      readSeniorLinkedPurchaseOrder(database, { ...senior, role }, 1)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries).toHaveLength(0);
  });
  it.each([0, null, undefined, false])(
    "rejects inactive or missing active status %s",
    async isActive => {
      await expect(
        readSeniorLinkedPurchaseOrder(database, { ...senior, isActive }, 1)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  );
  it.each([0, -1, NaN, 1.1])("rejects invalid order %s", async id => {
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, id)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("denies an unrelated parent before reading its header", async () => {
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, 2)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(queries).toHaveLength(0);
  });
  it("does not use a stale scope on the next read", async () => {
    await readSeniorLinkedPurchaseOrder(database, senior, 1);
    state.scope.clear();
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, 1)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.calls).toBe(2);
  });
  it("requires the actual parent and an actual scoped item after loading source IDs", async () => {
    state.scope = new Map([[99, new Set([901])]]);
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, 99)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    state.scope = new Map([[1, new Set([201])]]);
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, 1)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("merges a validated return line without trusting a foreign parent returned by a port", async () => {
    state.scope = new Map();
    state.replacements = [
      { purchaseOrderId: 1, itemId: 101 },
      { purchaseOrderId: 2, itemId: 201 },
    ];
    expect(
      (await readSeniorLinkedPurchaseOrder(database, senior, 1)).items.map(
        i => i.id
      )
    ).toEqual([101]);
  });
  it("batch-loads 1201 source lines without a query per item", async () => {
    const ids = Array.from({ length: 1201 }, (_, i) => 50000 + i);
    const insert = memory.prepare(
      "INSERT INTO purchase_order_items(id,purchaseOrderId,itemName,quantity,unit,status) VALUES(?,1,'Scoped line',1,'piece','pending')"
    );
    for (const id of ids) insert.run(id);
    state.scope = new Map([[1, new Set(ids)]]);
    const value = await readSeniorLinkedPurchaseOrder(database, senior, 1);
    expect(value.items).toHaveLength(1201);
    expect(queries).toHaveLength(4);
    expect(queries.slice(1).map(q => q.params.length - 1)).toEqual([
      500, 500, 201,
    ]);
  });
  it("propagates infrastructure failures", async () => {
    state.fail = Error("Infrastructure unavailable");
    await expect(
      readSeniorLinkedPurchaseOrder(database, senior, 1)
    ).rejects.toThrow("Infrastructure unavailable");
    expect(queries).toHaveLength(0);
  });
  it("rechecks source and exact saved image, denying siblings, grafted keys, missing rows and foreign parents", async () => {
    const key = (v: unknown) => (typeof v === "string" ? v : null);
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        101,
        1,
        "cmms/line-101.webp",
        key
      )
    ).toBe(true);
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        101,
        1,
        "cmms/invoice-101.webp",
        key
      )
    ).toBe(true);
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        102,
        1,
        "cmms/hidden.webp",
        key
      )
    ).toBe(false);
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        101,
        1,
        "cmms/hidden.webp",
        key
      )
    ).toBe(false);
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        101,
        2,
        "cmms/line-101.webp",
        key
      )
    ).toBe(false);
    state.scope.clear();
    expect(
      await canReadSeniorLinkedPurchasePhoto(
        database,
        senior,
        101,
        1,
        "cmms/line-101.webp",
        key
      )
    ).toBe(false);
  });
});

function procedure() {
  const filename = "server/routers/purchase/purchase-orders.router.ts";
  const source = ts.createSourceFile(
    filename,
    readFileSync(filename, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  let initializer = "";
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(source) === "linkedReadOnly"
    )
      initializer = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(initializer).toBeTruthy();
  return vm.runInNewContext(
    ts.transpileModule(`(${initializer})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      z,
      TRPCError,
      protectedProcedure,
      db: { getDb: async () => database },
      readSeniorLinkedPurchaseOrder,
    }
  );
}
describe("linked purchase media boundary", () => {
  it("uses the new source only after ordinary PO access fails and rechecks each saved image", async () => {
    const ref = { kind: "po" as const, id: 101, parentId: 1 };
    await expect(
      mediaAccessPort.authorize(senior, ref, "cmms/line-101.webp")
    ).resolves.toBeUndefined();
    await expect(
      mediaAccessPort.authorize(senior, { ...ref, id: 102 }, "cmms/hidden.webp")
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      mediaAccessPort.authorize(senior, ref, "cmms/other.webp")
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    state.scope.clear();
    await expect(
      mediaAccessPort.authorize(senior, ref, "cmms/line-101.webp")
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
describe("linked purchase RPC and central capability", () => {
  it("has a query-only senior grant and rejects other business roles centrally", () => {
    expect(
      businessRpcAllowed(senior, "query", "purchaseOrders.linkedReadOnly")
    ).toBe(true);
    expect(
      businessRpcAllowed(senior, "mutation", "purchaseOrders.linkedReadOnly")
    ).toBe(false);
    for (const role of [
      "accountant",
      "warehouse",
      "executive_director",
      "food_warehouse_assistant",
    ] as const)
      expect(
        businessRpcAllowed(
          { ...senior, role },
          "query",
          "purchaseOrders.linkedReadOnly"
        )
      ).toBe(false);
  });
  it("opens the direct RPC with current source checks", async () => {
    const caller = router({
      purchaseOrders: router({ linkedReadOnly: procedure() }),
    }).createCaller({ user: senior } as any);
    expect(
      (await caller.purchaseOrders.linkedReadOnly({ id: 1 })).items.map(
        (i: any) => i.id
      )
    ).toEqual([101]);
  });
  it("rejects direct non-senior and mutated arguments", async () => {
    const caller = (user: any) =>
      router({
        purchaseOrders: router({ linkedReadOnly: procedure() }),
      }).createCaller({ user } as any);
    await expect(
      caller({ ...senior, role: "owner" }).purchaseOrders.linkedReadOnly({
        id: 1,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(senior).purchaseOrders.linkedReadOnly({
        id: 1,
        readOnly: false,
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
