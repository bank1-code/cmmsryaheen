import { isPreConversionDelivery, type Snapshot } from "./model";

/** Preserve usage in its recorded physical unit; never infer it from the need. */
export function buildMaterialUsageSnapshot(state: Pick<Snapshot, "needs" | "deliveries">) {
  return state.needs.map(need => {
    const links = state.deliveries.filter(link => link.needId === need.id);
    const physical = need.catalogItemId == null || links.some(link =>
      link.replacementPlanId != null || isPreConversionDelivery(link));
    return {
      name: need.name, unit: need.unit, used: need.used, requested: need.requested,
      ...(physical && links.length > 0 ? { actualDeliveries: links.map(link => ({
        deliveryId: link.deliveryId, itemName: link.replacementName ?? need.name,
        quantity: link.quantity, unit: link.physicalUnit ?? need.unit,
        used: link.used, returned: link.returned,
      })) } : {}),
    };
  });
}
