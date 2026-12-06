import { relations } from "drizzle-orm/relations";
import { purchaseOrderItems, inventoryTransactions, purchaseOrders, warehouseReceiptItems } from "./schema";

















export const inventoryTransactionsRelations = relations(inventoryTransactions, ({one}) => ({
	purchaseOrderItem: one(purchaseOrderItems, {
		fields: [inventoryTransactions.purchaseOrderItemId],
		references: [purchaseOrderItems.id]
	}),
}));

export const purchaseOrderItemsRelations = relations(purchaseOrderItems, ({one, many}) => ({
	inventoryTransactions: many(inventoryTransactions),
	purchaseOrder: one(purchaseOrders, {
		fields: [purchaseOrderItems.purchaseOrderId],
		references: [purchaseOrders.id]
	}),
	warehouseReceiptItems: many(warehouseReceiptItems),
}));

export const purchaseOrdersRelations = relations(purchaseOrders, ({many}) => ({
	purchaseOrderItems: many(purchaseOrderItems),
}));

export const warehouseReceiptItemsRelations = relations(warehouseReceiptItems, ({one}) => ({
	purchaseOrderItem: one(purchaseOrderItems, {
		fields: [warehouseReceiptItems.purchaseOrderItemId],
		references: [purchaseOrderItems.id]
	}),
}));
