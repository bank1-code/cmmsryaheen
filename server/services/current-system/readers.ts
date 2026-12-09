import { and, asc, eq, gt, inArray, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { assets, catalogItems, catalogNodes, deliveryDocuments, inventory, inventoryLotBalances, inventoryLots, materialExecutionCostContexts, purchaseOrderItems, purchaseOrders, sections, sites, tickets, users, warehouseReceiptItems, warehouseReceipts, warehouses, warehouseTransfers } from "../../../drizzle/schema";
import { materialExecutionCostsEnabled } from "../../services/material-costs/feature";
import { getDb } from "../../_core/db/client";
import { createRecipientWarehouseReturn, issueDelivery } from "../../_core/db/warehouse-returns";
import { isInventoryLotsEnabled } from "../../_core/inventory-lots";
import { filterSpecificationLots, loadEmergencyHolds, specificationAvailableSql } from "../../services/purchase-specification-guards";
import type {
  CatalogAdapter,
  DeliveryAdapter,
  InventoryAdapter,
  InventoryIssueAdapter,
  RecipientReturnAdapter,
  MaintenanceTargetAdapter,
  CurrentAssetRef,
  CurrentCatalogItemRef,
  CurrentExternalId,
  CurrentMaintenanceTargetRef,
  CurrentPurchaseOrderItemRef,
  CurrentPurchaseOrderRef,
  CurrentSectionRef,
  CurrentSiteRef,
  CurrentUserRef,
  CurrentWarehouseRef,
  UsersAdapter,
  WarehouseAdapter,
  WarehouseTransferAdapter,
  PurchaseAdapter,
  TicketAdapter,
  CurrentTicketRef,
} from "./contracts";


export class CurrentExternalReferenceError extends Error {
  constructor(
    public readonly referenceType: "user" | "warehouse" | "catalog_item",
    public readonly referenceId: number,
    message: string,
  ) {
    super(message);
    this.name = "CurrentExternalReferenceError";
  }
}


async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("تعذر الاتصال بقاعدة البيانات");
  return db;
}


async function getWarehouseRef(
  id: CurrentExternalId,
): Promise<CurrentWarehouseRef | null> {
  const db = await requireDb();
  const rows = await db
    .select({
      id: warehouses.id,
      code: warehouses.code,
      nameAr: warehouses.nameAr,
      nameEn: warehouses.nameEn,
      isActive: warehouses.isActive,
    })
    .from(warehouses)
    .where(eq(warehouses.id, id))
    .limit(1);
  const row = rows[0];
  return row
    ? {
        id: row.id,
        code: row.code,
        nameAr: row.nameAr,
        nameEn: row.nameEn,
        isActive: row.isActive === 1,
      }
    : null;
}


/** Current CMMS warehouse adapter. PM V2 references warehouses but never owns them. */
export const currentWarehouseAdapter: WarehouseAdapter = {
  async listActiveWarehouses(): Promise<CurrentWarehouseRef[]> {
    const db = await requireDb();
    const rows = await db
      .select({
        id: warehouses.id,
        code: warehouses.code,
        nameAr: warehouses.nameAr,
        nameEn: warehouses.nameEn,
        isActive: warehouses.isActive,
      })
      .from(warehouses)
      .where(eq(warehouses.isActive, 1))
      .orderBy(asc(warehouses.nameAr));
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      nameAr: row.nameAr,
      nameEn: row.nameEn,
      isActive: row.isActive === 1,
    }));
  },

  getWarehouseById: getWarehouseRef,

  async requireActiveWarehouse(id: CurrentExternalId): Promise<CurrentWarehouseRef> {
    const warehouse = await getWarehouseRef(id);
    if (!warehouse) {
      throw new CurrentExternalReferenceError(
        "warehouse",
        id,
        "المستودع المحدد غير موجود",
      );
    }
    if (!warehouse.isActive) {
      throw new CurrentExternalReferenceError(
        "warehouse",
        id,
        "المستودع المحدد غير فعال",
      );
    }
    return warehouse;
  },

  async requireSingleActiveMainWarehouse(): Promise<CurrentWarehouseRef> {
    const db = await requireDb();
    // Match the current receiving workflow contract: resolve dynamically and
    // reject an ambiguous Main-Warehouse configuration instead of hard-coding ID 1.
    const rows = await db
      .select({
        id: warehouses.id,
        code: warehouses.code,
        nameAr: warehouses.nameAr,
        nameEn: warehouses.nameEn,
        isActive: warehouses.isActive,
      })
      .from(warehouses)
      .where(and(eq(warehouses.type, "main"), eq(warehouses.isActive, 1)))
      .orderBy(asc(warehouses.id))
      .limit(2);

    if (rows.length === 0) {
      throw new CurrentExternalReferenceError(
        "warehouse",
        0,
        "لا يوجد مستودع رئيسي مفعّل يمكن استخدامه لفحص طلبات PM V2",
      );
    }
    if (rows.length > 1) {
      throw new CurrentExternalReferenceError(
        "warehouse",
        0,
        "يوجد أكثر من مستودع رئيسي مفعّل؛ يجب تصحيح إعداد المخازن قبل معالجة طلبات PM V2",
      );
    }

    const row = rows[0];
    return {
      id: row.id,
      code: row.code,
      nameAr: row.nameAr,
      nameEn: row.nameEn,
      isActive: row.isActive === 1,
    };
  },
};


/**
 * Current Inventory availability adapter. It is read-only: PM V2 never changes
 * stock here. With lot tracking enabled, positive lot balances are the usable
 * quantity because the current issue workflow requires a valid Lot/QR.
 */
async function getCatalogAvailabilitiesReadOnly(
  catalogItemIds: CurrentExternalId[],
  warehouseId: CurrentExternalId,
) {
  const ids = [...new Set(catalogItemIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return [];

  const db = await requireDb();
  const rows = await db
    .select({
      id: inventory.id,
      catalogItemId: inventory.linkedItemId,
      quantity: inventory.quantity,
      unit: inventory.unit,
      issueUnit: inventory.issueUnit,
    })
    .from(inventory)
    .where(
      and(
        inArray(inventory.linkedItemId, ids),
        eq(inventory.warehouseId, warehouseId),
        eq(inventory.isFrozen, 0),
      ),
    );

  const byCatalog = new Map<number, typeof rows>();
  for (const row of rows) {
    if (!row.catalogItemId) continue;
    const current = byCatalog.get(row.catalogItemId) ?? [];
    current.push(row);
    byCatalog.set(row.catalogItemId, current);
  }

  const lotsRequired = isInventoryLotsEnabled();
  const lotTotals = new Map<number, number>();
  if (lotsRequired && rows.length > 0) {
    const balances = await db
      .select({
        lotId: inventoryLotBalances.lotId,
        inventoryId: inventoryLotBalances.inventoryId,
        quantity: inventoryLotBalances.quantity,
      })
      .from(inventoryLotBalances)
      .where(
        and(
          inArray(inventoryLotBalances.inventoryId, rows.map((row) => row.id)),
          gt(inventoryLotBalances.quantity, "0"),
        ),
      );
    const eligibleBalances = await filterSpecificationLots(db, balances, (row) => Number(row.lotId));
    for (const balance of eligibleBalances) {
      lotTotals.set(
        balance.inventoryId,
        (lotTotals.get(balance.inventoryId) ?? 0) + Number(balance.quantity || 0),
      );
    }
  }

  return ids.map((catalogItemId) => {
    const matching = byCatalog.get(catalogItemId) ?? [];
    if (matching.length > 1) {
      return {
        catalogItemId,
        warehouseId,
        inventoryId: null,
        availableQuantity: 0,
        unit: null,
        lotsRequired,
        ambiguous: true,
      };
    }

    const row = matching[0];
    if (!row) {
      return {
        catalogItemId,
        warehouseId,
        inventoryId: null,
        availableQuantity: 0,
        unit: null,
        lotsRequired,
        ambiguous: false,
      };
    }

    return {
      catalogItemId,
      warehouseId,
      inventoryId: row.id,
      availableQuantity: lotsRequired
        ? lotTotals.get(row.id) ?? 0
        : Number(row.quantity || 0),
      unit: row.issueUnit || row.unit || null,
      lotsRequired,
      ambiguous: false,
    };
  });
}


export const currentInventoryAdapter: InventoryAdapter = {
  async listAvailableCatalogItemIds(warehouseId, limit = 120) {
    const db = await requireDb();
    const safeLimit = Math.min(Math.max(Math.trunc(limit || 120), 1), 250);
    const scanLimit = Math.min(safeLimit * 4, 1000);

    const rows = isInventoryLotsEnabled()
      ? await db
          .select({
            inventoryId: inventory.id,
            catalogItemId: inventory.linkedItemId,
          })
          .from(inventory)
          .innerJoin(inventoryLotBalances, eq(inventoryLotBalances.inventoryId, inventory.id))
          .innerJoin(inventoryLots, eq(inventoryLots.id, inventoryLotBalances.lotId))
          .where(
            and(
              eq(inventory.warehouseId, warehouseId),
              eq(inventory.isFrozen, 0),
              gt(inventoryLotBalances.quantity, "0"),
              gt(specificationAvailableSql("inventory_lots", sql`${inventory.id}`, sql`${inventoryLotBalances.quantity}`), 0),
            ),
          )
          .groupBy(inventory.id, inventory.linkedItemId)
          .orderBy(asc(inventory.linkedItemId), asc(inventory.id))
          .limit(scanLimit)
      : await db
          .select({
            inventoryId: inventory.id,
            catalogItemId: inventory.linkedItemId,
          })
          .from(inventory)
          .where(
            and(
              eq(inventory.warehouseId, warehouseId),
              eq(inventory.isFrozen, 0),
              gt(inventory.quantity, 0),
            ),
          )
          .orderBy(asc(inventory.linkedItemId), asc(inventory.id))
          .limit(scanLimit);

    const seen = new Set<number>();
    const result: number[] = [];
    for (const row of rows) {
      const catalogItemId = Number(row.catalogItemId || 0);
      if (!Number.isInteger(catalogItemId) || catalogItemId <= 0 || seen.has(catalogItemId)) continue;
      seen.add(catalogItemId);
      result.push(catalogItemId);
      if (result.length >= safeLimit) break;
    }
    return result;
  },

  async getInventoryItemById(inventoryId) {
    const db = await requireDb();
    const rows = await db
      .select({
        id: inventory.id,
        warehouseId: inventory.warehouseId,
        catalogItemId: inventory.linkedItemId,
        quantity: inventory.quantity,
        issueUnit: inventory.issueUnit,
        fallbackUnit: inventory.unit,
      })
      .from(inventory)
      .where(eq(inventory.id, inventoryId))
      .limit(1);
    const row = rows[0];
    return row
      ? {
          id: row.id,
          warehouseId: row.warehouseId,
          catalogItemId: row.catalogItemId,
          quantity: Number(row.quantity || 0),
          unit: row.issueUnit || row.fallbackUnit || null,
        }
      : null;
  },

  async getCatalogAvailability(catalogItemId, warehouseId) {
    const results = await getCatalogAvailabilitiesReadOnly([catalogItemId], warehouseId);
    return results[0] ?? {
      catalogItemId,
      warehouseId,
      inventoryId: null,
      availableQuantity: 0,
      unit: null,
      lotsRequired: isInventoryLotsEnabled(),
      ambiguous: false,
    };
  },

  getCatalogAvailabilities: getCatalogAvailabilitiesReadOnly,

  async listAvailableLots(inventoryId) {
    const db = await requireDb();
    const rows = await db
      .select({
        id: inventoryLots.id,
        inventoryId: inventoryLotBalances.inventoryId,
        lotCode: inventoryLots.lotCode,
        trackingToken: inventoryLots.trackingToken,
        quantity: inventoryLotBalances.quantity,
        expiryDate: inventoryLots.expiryDate,
        createdAt: inventoryLots.createdAt,
      })
      .from(inventoryLotBalances)
      .innerJoin(inventoryLots, eq(inventoryLots.id, inventoryLotBalances.lotId))
      .where(and(eq(inventoryLotBalances.inventoryId, inventoryId), gt(inventoryLotBalances.quantity, "0")))
      .orderBy(asc(inventoryLots.createdAt), asc(inventoryLots.id));

    const eligibleRows = await filterSpecificationLots(db, rows, (row) => Number(row.id));
    return eligibleRows.filter(row => Number(row.quantity) > 0).map((row) => ({
      id: Number(row.id),
      inventoryId: Number(row.inventoryId),
      lotCode: String(row.lotCode),
      trackingToken: String(row.trackingToken),
      quantity: Number(row.quantity || 0),
      expiryDate: row.expiryDate == null ? null : String(row.expiryDate),
      createdAt: String(row.createdAt),
    }));
  },
};