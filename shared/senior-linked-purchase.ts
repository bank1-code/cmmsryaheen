/** Narrow read-only projection for an existing senior procurement follow-up source. */
export interface SeniorLinkedPurchaseItem {
  id: number;
  purchaseOrderId: number;
  itemName: string;
  itemName_ar: string | null;
  itemName_en: string | null;
  itemName_ur: string | null;
  description: string | null;
  description_ar: string | null;
  description_en: string | null;
  description_ur: string | null;
  notes: string | null;
  quantity: number;
  unit: string | null;
  status: string;
  requiredDate: string | null;
  estimatedUnitCost: string | null;
  estimatedTotalCost: string | null;
  actualUnitCost: string | null;
  actualTotalCost: string | null;
  supplierName: string | null;
  supplierInvoiceNumber: string | null;
  delegateName: string | null;
  siteName: string | null;
  sectionName: string | null;
  assetName: string | null;
  photoUrl: string | null;
  invoicePhotoUrl: string | null;
  purchasedPhotoUrl: string | null;
  warehousePhotoUrl: string | null;
}
export interface SeniorLinkedPurchaseOrder {
  id: number;
  poNumber: string;
  status: string;
  createdAt: string;
  submittedAt: string | null;
  requestedByName: string | null;
  readOnly: true;
  items: SeniorLinkedPurchaseItem[];
}
