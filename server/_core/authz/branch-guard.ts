import {
  outsideBranch,
  requireRecords,
  type BranchScope,
  type Resource,
} from "./branch-scope";

// Additional scope for the consolidated branch manager. Existing procedure,
// assignment, creator, approval and workflow checks still run afterwards.
export const branchAccountPaths = new Set([
  "auth.me",
  "auth.login",
  "auth.logout",
  "auth.changePassword",
  "translation.setLanguage",
  "system.catalogMode",
  "system.health",
  "push.getVapidPublicKey",
  "push.subscribe",
  "push.unsubscribe",
  "push.getStatus",
]);
const allowed = new Set([
  "deliveryDocuments.list",
  "deliveryDocuments.getForPrint",
  "deliveryDocuments.incrementPrint",
  "returnDocuments.list",
  "returnDocuments.incrementPrint",
  "warehouseIssueBatches.list",
  "warehouseIssueBatches.getById",
  "warehouseIssueBatches.incrementPrint",
  "supplierReturns.list",
  "supplierReturns.chooseReplacement",
  "supplierReturns.cancelAfterRefund",
  "materialCosts.status",
  "materialCosts.report",
  "sites.list",
  "sections.list",
  "assets.list",
  "assets.getByRfid",
  "assets.getById",
  "assets.linkRfidTag",
  "assets.create",
  "assets.update",
  "assetCategories.list",
  "nfc.lookupTag",
  "nfc.scanTag",
  "yourWork.list",
  "users.list",
  "users.byRole",
  "users.listTechnicians",
  "technicians.list",
  "centerCategories.list",
  "catalog.units.list",
  "catalog.items.list",
  "catalog.nodes.list",
  "catalog.items.getById",
  "inventory.catalogStock",
  "supplierReturns.status",
  "delegatePricingBundles.status",
  "notifications.summary",
  "notifications.list",
  "notifications.unreadCount",
  "notifications.markAllRead",
  "notifications.markRead",
  "inspectionResults.dashboardStats",
  "inspectionResults.listByTicket",
  "inspectionResults.listByAsset",
  "attachments.list",
  "attachments.add",
  "translation.getEntityTranslations",
  "translation.getBatchTranslations",
  "translation.getEntityFieldMap",
  "improvementIdeas.listPaginated",
  "improvementIdeas.getById",
  "improvementIdeas.create",
  "improvementIdeas.getGroupedClassifiedCounts",
  "improvementIdeas.getClassifiedByGroup",
  "externalMaintenance.routeReviews",
  "externalMaintenance.decideRouteReview",
  ...[
    "ticketsByStatus",
    "ticketsByCategory",
    "ticketsByPriority",
    "monthlySummary",
    "costComparison",
    "sectionReport",
    "technicianPerformance",
    "externalTechnicianPerformance",
    "maintenanceCycleReport",
    "purchaseCycleReport",
    "costReport",
  ].map(p => "reports." + p),
  ...[
    "list",
    "listPaginated",
    "inboxCounts",
    "getById",
    "executionReferences",
    "items",
    "history",
    "departmentPlan",
    "create",
    "update",
    "delete",
    "submitForTriage",
    "triage",
    "triageTicket",
    "triageMulti",
    "getConfirmation",
    "closeParentTicket",
    "closeBySupervisor",
    "confirmCompletion",
    "finalClose",
    "close",
    "closeTicketItem",
    "materialAssignment",
    "reviewInspection",
    "approveWork",
    "approveWorkForItem",
    "markReadyForClosure",
    "createDepartmentTask",
    "assignDepartmentTask",
    "promoteDepartmentTask",
    "assign",
    "approve",
  ].map(p => "tickets." + p),
  ...[
    "list",
    "getById",
    "actionableForMe",
    "actionableItemsForMe",
    "myRequestedItems",
    "itemHistory",
    "documentPermission",
    "listPricingBatches",
    "delegateAssignmentOptions",
    "create",
    "saveDraft",
    "updateDraft",
    "submitDraft",
    "reviewItems",
    "reject",
    "resubmit",
    "resubmitCancelledPurchase",
    "finalizeCancelledItem",
    "resubmitItemRevision",
    "editItem",
    "editAndResubmitReturnedItem",
    "deleteItem",
    "delete",
    "cancelItem",
    "resolveDelegateChange",
    "incrementPrintCount",
    "confirmDeliveryToRequester",
    "close",
  ].map(p => "purchaseOrders." + p),
]);
const entities: Record<string, Resource> = {
  DELIVERY_DOCUMENT: "delivery_documents",
  RETURN_DOCUMENT: "return_documents",
  TICKET: "tickets",
  TICKET_ITEM: "ticket_items",
  PURCHASE_ORDER: "purchase_orders",
  PO: "purchase_orders",
  PO_ITEM: "purchase_order_items",
  PURCHASE_ORDER_ITEM: "purchase_order_items",
  ASSET: "assets",
  IMPROVEMENT_IDEA: "improvement_ideas",
  SITE: "sites",
  SECTION: "sections",
  NOTIFICATION: "notifications",
};
export function checkLocation(
  scope: BranchScope,
  sectionId: unknown,
  siteId: unknown
) {
  if (!scope.branches.some(b => b.id === sectionId && b.siteId === siteId))
    outsideBranch();
}
export function assertBranchCapability(path: string) {
  if (!allowed.has(path)) outsideBranch();
}
export async function assertBranchRpc(
  scope: BranchScope,
  path: string,
  input: any = {},
  read = requireRecords
) {
  assertBranchCapability(path);
  const data = input ?? {};
  const check = (resource: Resource, ids: number[]) =>
    read(resource, ids, scope);
  const [group, action] = path.split(".");
  if (group === "deliveryDocuments" && action !== "list")
    await check("delivery_documents", [data.id]);
  if (group === "returnDocuments" && action !== "list")
    await check("return_documents", [data.id]);
  if (group === "warehouseIssueBatches" && action !== "list")
    await check("warehouse_issue_batches", [data.id]);
  if (group === "supplierReturns" && !["list", "status"].includes(action))
    await check("supplier_return_cases", [data.caseId]);
  if (
    group === "attachments" ||
    (group === "translation" && action !== "getEntityFieldMap")
  ) {
    const type = String(data.entityType).toUpperCase();
    if (
      group === "translation" &&
      ["USER", "TECHNICIAN", "CENTER_CATEGORY", "ASSET_CATEGORY"].includes(type)
    )
      return;
    if (!Object.hasOwn(entities, type)) outsideBranch();
    const ids =
      action === "getBatchTranslations" ? data.entityIds : [data.entityId];
    if (!Array.isArray(ids)) outsideBranch();
    if (ids.length) await check(entities[type], ids);
    return;
  }
  const lines = Array.isArray(data.items) ? data.items : [];
  if (path === "tickets.create" && data.fromIdeaId != null)
    await check("improvement_ideas", [data.fromIdeaId]);
  if (
    group === "tickets" &&
    !["list", "listPaginated", "inboxCounts", "create"].includes(action)
  ) {
    if (["approveWorkForItem", "closeTicketItem"].includes(action))
      await check("ticket_items", [data.ticketItemId]);
    else {
      const byTicketId = [
        "executionReferences",
        "items",
        "history",
        "departmentPlan",
        "materialAssignment",
        "createDepartmentTask",
        "assignDepartmentTask",
        "promoteDepartmentTask",
      ].includes(action);
      const [ticket] = await check("tickets", [
        byTicketId ? data.ticketId : data.id,
      ]);
      if (action === "update" && data.siteId != null)
        checkLocation(scope, ticket.sectionId, data.siteId);
    }
  }
  if (
    group === "externalMaintenance" ||
    path === "inspectionResults.listByTicket"
  )
    await check("tickets", [data.ticketId]);
  if (path === "improvementIdeas.getById")
    await check("improvement_ideas", [data.id]);
  if (path === "assets.getById" || path === "assets.update") {
    const [asset] = await check("assets", [data.id]);
    if (action === "update")
      checkLocation(
        scope,
        data.sectionId ?? asset.sectionId,
        data.siteId ?? asset.siteId
      );
  }
  if (["assets.linkRfidTag", "inspectionResults.listByAsset"].includes(path))
    await check("assets", [data.assetId]);
  if (group === "purchaseOrders") {
    if (
      [
        "getById",
        "delete",
        "updateDraft",
        "submitDraft",
        "reject",
        "resubmit",
        "close",
        "incrementPrintCount",
      ].includes(action)
    )
      await check("purchase_orders", [data.id]);
    if (["reviewItems", "documentPermission"].includes(action))
      await check("purchase_orders", [data.poId]);
    if (
      [
        "listPricingBatches",
        "editItem",
        "deleteItem",
        "editAndResubmitReturnedItem",
      ].includes(action)
    )
      await check("purchase_orders", [data.purchaseOrderId]);
    if (
      ["editItem", "deleteItem", "editAndResubmitReturnedItem"].includes(action)
    )
      await check("purchase_order_items", [data.id]);
    if (
      [
        "itemHistory",
        "cancelItem",
        "confirmDeliveryToRequester",
        "resubmitCancelledPurchase",
        "resolveDelegateChange",
        "finalizeCancelledItem",
        "resubmitItemRevision",
      ].includes(action)
    )
      await check("purchase_order_items", [data.itemId]);
    if (action === "reviewItems")
      await check(
        "purchase_order_items",
        lines.map((line: any) => line?.id)
      );
    if (data.ticketId != null) await check("tickets", [data.ticketId]);
    if (data.ticketItemId != null)
      await check("ticket_items", [data.ticketItemId]);
    if (data.fromIdeaId != null)
      await check("improvement_ideas", [data.fromIdeaId]);
    if (action === "updateDraft") {
      const ids = lines.flatMap((line: any) =>
        line?.id != null ? [line.id] : []
      );
      if (ids.length) await check("purchase_order_items", ids);
    }
    if (data.supplierReturnPlanId != null)
      await check("supplier_return_replacement_plans", [
        data.supplierReturnPlanId,
      ]);
    if (data.ticketTeam || data.itPurchaseNeedId || data.pmv2RequestItemId)
      outsideBranch();
  }
  if (
    [
      "tickets.create",
      "assets.create",
      "improvementIdeas.create",
      "purchaseOrders.create",
      "purchaseOrders.saveDraft",
      "purchaseOrders.updateDraft",
    ].includes(path)
  ) {
    const contexts = [data, ...lines].map(line => ({
      sectionId: line?.sectionId ?? data.sectionId,
      siteId: line?.siteId ?? data.siteId,
      assetId: line?.assetId,
    }));
    for (const line of contexts)
      checkLocation(scope, line.sectionId, line.siteId);
    const ids = contexts.flatMap(line =>
      line.assetId != null ? [line.assetId] : []
    );
    if (ids.length) {
      const assets = new Map((await check("assets", ids)).map(a => [a.id, a]));
      for (const line of contexts)
        if (
          line.assetId != null &&
          assets.get(line.assetId)?.sectionId !== line.sectionId
        )
          outsideBranch();
    }
  }
}
