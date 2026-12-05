import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
vi.mock("../services/purchase-specification-guards", () => ({ filterSpecificationLots: async (_: any, rows: any[]) => rows.filter(row => row.id !== 2) }));
import { physicalInventoryAvailabilities, physicalInventoryAvailability } from "../pmv2/materials/physical-inventory";

describe("physical PMV2 inventory reads", () => {
  it("loads 1001 repeated stock IDs by bounded chunks, preserving frozen and lot holds", async () => {
    const dialect = new MySqlDialect();
    let calls = 0;
    const db = { execute: async (statement: any) => {
      calls++;
      const query = dialect.sqlToQuery(statement);
      const ids = query.params.filter(value => typeof value === "number") as number[];
      if (query.sql.includes("FROM inventory i")) return [ids.filter(id => id !== 999).map(id => ({ id, warehouseId: 20, itemName: `item ${id}`, unit: "حبة", quantity: 5, isActive: 1, isFrozen: id === 3 ? 1 : 0, linkedItemId: null }))];
      return [ids.map(id => ({ inventoryId: id, id, lotCode: `LOT-${id}`, trackingToken: `token-${id}`, unit: "حبة", quantity: 4, createdAt: "2026-12-05" }))];
    } };
    const ids = Array.from({ length: 1001 }, (_, index) => index + 1);
    const result = await physicalInventoryAvailabilities(db, [...ids, ...ids]);
    expect(calls).toBe(6);
    expect(result.has(999)).toBe(false);
    expect(result.has(3)).toBe(false);
    expect(result.get(2)?.availableQuantity).toBe(0); // held lot omitted
    expect(result.get(1)?.availableQuantity).toBe(4);
  });
  it("does not reuse a previous request's physical balance", async () => {
    let quantity = 4;
    const db = { execute: async (statement: any) => {
      const query = new MySqlDialect().sqlToQuery(statement);
      return query.sql.includes("FROM inventory i")
        ? [[{ id: 1, warehouseId: 20, itemName: "item", unit: "حبة", quantity, isActive: 1, isFrozen: 0 }]]
        : [[{ inventoryId: 1, id: 1, lotCode: "LOT-1", trackingToken: "token", unit: "حبة", quantity, createdAt: "2026-12-05" }]];
    } };
    expect((await physicalInventoryAvailabilities(db, [1])).get(1)?.availableQuantity).toBe(4);
    quantity = 1;
    expect((await physicalInventoryAvailabilities(db, [1])).get(1)?.availableQuantity).toBe(1);
  });
  it("rejects a missing or inaccessible single stock source", async () => {
    await expect(physicalInventoryAvailability({ execute: async () => [[]] }, 10, 20)).rejects.toThrow();
  });
});
