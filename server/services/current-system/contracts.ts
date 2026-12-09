/**
 * PM V2 external adapter contracts.
 *
 * PM V2 owns only its bounded-module data. Existing CMMS master/workflow data
 * is consumed through these contracts so the module does not duplicate or
 * physically FK itself to external ownership boundaries.
 */

export type CurrentExternalId = number;

export interface CurrentUserRef {
  id: CurrentExternalId;
  name: string | null;
  role: string;
  isActive: boolean;
}

export interface CurrentWarehouseRef {
  id: CurrentExternalId;
  code: string;
  nameAr: string;
  nameEn: string | null;
  isActive: boolean;
}


export interface CurrentCatalogItemRef {
  id: CurrentExternalId;
  code: string | null;
  nameAr: string;
  nameEn: string;
  unit: string | null;
  isActive: boolean;
  /** Operator-facing taxonomy path from current Catalog Master Data. */
  categoryPathAr: string | null;
  categoryPathEn: string | null;
}

export interface CurrentInventoryItemRef {
  id: CurrentExternalId;
  warehouseId: CurrentExternalId | null;
  catalogItemId: CurrentExternalId | null;
  quantity: number;
  unit: string | null;
}


export interface CurrentInventoryLotRef {
  id: CurrentExternalId;
  inventoryId: CurrentExternalId;
  lotCode: string;
  trackingToken: string;
  quantity: number;
  expiryDate: string | null;
  createdAt: string;
}

export interface CurrentIssueCostTarget {
  beneficiarySiteId: CurrentExternalId;
  beneficiarySectionId: CurrentExternalId;
  beneficiaryAssetId?: CurrentExternalId | null;
}

export interface CurrentInventoryIssueResult {
  deliveryNumber: string;
  deliveryDocumentId: CurrentExternalId | null;
  inventoryTransactionId: CurrentExternalId;
  lotId: CurrentExternalId | null;
  lotCode: string | null;
  lotTrackingToken: string | null;
  quantity: number;
  unit: string;
}

export interface CurrentRecipientReturnResult {
  returnId: CurrentExternalId;
  returnNumber: string;
  sourceDeliveryDocumentId?: CurrentExternalId;
  lotId: CurrentExternalId;
  lotCode: string | null;
  returnedQuantity: number;
}
export interface CurrentInventoryAvailabilityRef {
  catalogItemId: CurrentExternalId;
  warehouseId: CurrentExternalId;
  inventoryId: CurrentExternalId | null;
  availableQuantity: number;
  unit: string | null;
  lotsRequired: boolean;
  ambiguous: boolean;
}

/**
 * Read-only view of a confirmed Delivery Document created by the current
 * Inventory/Delivery workflow. PM V2 never creates these rows; it only
 * validates and links them after the existing workflow succeeds.
 */
export interface CurrentDeliveryRef {
  executionSource?: string | null;
  executionId?: number | null;
  executionItemId?: number | null;
  id: CurrentExternalId;
  deliveryNumber: string;
  inventoryId: CurrentExternalId;
  warehouseId: CurrentExternalId | null;
  catalogItemId: CurrentExternalId | null;
  inventoryTransactionId: CurrentExternalId;
  inventoryLotId: CurrentExternalId | null;
  lotCode: string | null;
  purchaseOrderItemId: CurrentExternalId | null;
  deliveredToId: CurrentExternalId | null;
  quantity: number;
  unit: string | null;
  createdAt: string;
}

export interface CurrentWarehouseTransferRef {
  id: CurrentExternalId;
  transferNumber: string;
  batchId: CurrentExternalId | null;
  fromWarehouseId: CurrentExternalId;
  toWarehouseId: CurrentExternalId;
  fromInventoryId: CurrentExternalId;
  catalogItemId: CurrentExternalId | null;
  inventoryLotId?: CurrentExternalId | null;
  quantity: number;
  unit: string | null;
  createdById: CurrentExternalId;
  createdAt: string;
}


export interface CurrentTicketRef {
  id: CurrentExternalId;
  ticketNumber: string;
  status: string;
  maintenancePath: string | null;
}

export interface CurrentPurchaseOrderRef {
  id: CurrentExternalId;
  poNumber: string;
  status: string;
}

export interface CurrentPurchaseOrderItemRef {
  id: CurrentExternalId;
  purchaseOrderId: CurrentExternalId;
  catalogItemId: CurrentExternalId | null;
  itemName: string;
  quantity: number;
  unit: string | null;
  status: string;
  inventoryReceivedQuantity: number;
  specificationHeldQuantity?: number;
}

export type CurrentMaintenanceTargetRef =
  | { type: "site"; siteId: CurrentExternalId }
  | { type: "section"; sectionId: CurrentExternalId }
  | { type: "asset"; assetId: CurrentExternalId };

export interface CurrentSiteRef {
  id: CurrentExternalId;
  name: string;
  isActive: boolean;
}

export interface CurrentSectionRef {
  id: CurrentExternalId;
  siteId: CurrentExternalId;
  name: string;
  isActive: boolean;
}

export interface CurrentAssetRef {
  id: CurrentExternalId;
  siteId: CurrentExternalId | null;
  sectionId: CurrentExternalId | null;
  name: string;
  status: string;
}

export interface UsersAdapter {
  listActiveUsers(): Promise<CurrentUserRef[]>;
  getUserById(id: CurrentExternalId): Promise<CurrentUserRef | null>;
  requireActiveUser(id: CurrentExternalId): Promise<CurrentUserRef>;
}

export interface WarehouseAdapter {
  listActiveWarehouses(): Promise<CurrentWarehouseRef[]>;
  getWarehouseById(id: CurrentExternalId): Promise<CurrentWarehouseRef | null>;
  requireActiveWarehouse(id: CurrentExternalId): Promise<CurrentWarehouseRef>;
  requireSingleActiveMainWarehouse(): Promise<CurrentWarehouseRef>;
}

export interface MaintenanceTargetAdapter {
  listSites(): Promise<CurrentSiteRef[]>;
  listSections(siteId?: CurrentExternalId): Promise<CurrentSectionRef[]>;
  listAssets(filters?: {
    siteId?: CurrentExternalId;
    sectionId?: CurrentExternalId;
  }): Promise<CurrentAssetRef[]>;
  validateTarget(target: CurrentMaintenanceTargetRef): Promise<boolean>;
}

export interface CatalogAdapter {
  searchActiveItems(query?: string, limit?: number): Promise<CurrentCatalogItemRef[]>;
  getItemById(id: CurrentExternalId): Promise<CurrentCatalogItemRef | null>;
  getItemsByIds(ids: CurrentExternalId[]): Promise<CurrentCatalogItemRef[]>;
  requireActiveItem(id: CurrentExternalId): Promise<CurrentCatalogItemRef>;
}

export interface InventoryAdapter {
  /** Read-only Catalog identities that currently have usable stock in a Warehouse. */
  listAvailableCatalogItemIds(
    warehouseId: CurrentExternalId,
    limit?: number,
  ): Promise<CurrentExternalId[]>;
  getInventoryItemById(
    inventoryId: CurrentExternalId,
  ): Promise<CurrentInventoryItemRef | null>;
  getCatalogAvailability(
    catalogItemId: CurrentExternalId,
    warehouseId: CurrentExternalId,
  ): Promise<CurrentInventoryAvailabilityRef>;
  getCatalogAvailabilities(
    catalogItemIds: CurrentExternalId[],
    warehouseId: CurrentExternalId,
  ): Promise<CurrentInventoryAvailabilityRef[]>;
  listAvailableLots(inventoryId: CurrentExternalId): Promise<CurrentInventoryLotRef[]>;
}

export interface InventoryIssueAdapter {
  issueDelivery(input: {
    taskItemId?: CurrentExternalId;
    inventoryId: CurrentExternalId;
    quantity: number;
    unit?: string;
    performedById: CurrentExternalId;
    deliveredToId: CurrentExternalId;
    lotTrackingToken: string;
    notes?: string;
    costTarget: CurrentIssueCostTarget;
  }, transaction?: any): Promise<CurrentInventoryIssueResult>;
}

export interface RecipientReturnAdapter {
  createReturn(input: {
    sourceDeliveryDocumentId: CurrentExternalId;
    returnedQuantity: number;
    reason: string;
    returnedById: CurrentExternalId;
  }, transaction?: any): Promise<CurrentRecipientReturnResult>;
}

export interface DeliveryAdapter {
  getDeliveryByNumber(deliveryNumber: string, transaction?: any): Promise<CurrentDeliveryRef | null>;
}

export interface WarehouseTransferAdapter {
  /**
   * Resolve already-created Warehouse Transfer rows by their authoritative
   * transfer numbers. Missing numbers are intentionally not synthesized.
   */
  getTransfersByNumbers(
    transferNumbers: string[],
  ): Promise<CurrentWarehouseTransferRef[]>;
}

export interface TicketAdapter {
  getTicketsByIds(ids: CurrentExternalId[]): Promise<CurrentTicketRef[]>;
}

export interface PurchaseAdapter {
  getOrdersByIds(ids: CurrentExternalId[]): Promise<CurrentPurchaseOrderRef[]>;
  getItemsByIds(ids: CurrentExternalId[]): Promise<CurrentPurchaseOrderItemRef[]>;
  getOrderWithItems(purchaseOrderId: CurrentExternalId): Promise<{
    order: CurrentPurchaseOrderRef;
    items: CurrentPurchaseOrderItemRef[];
  } | null>;
}

