/** Source identity survives product-mode changes. The server revalidates every field. */
export function hasMaterialPurchaseSource(input: { requestItemId?: number; name: string; unit: string; quantity: number }): boolean {
  return Number.isSafeInteger(input.requestItemId) && Number(input.requestItemId) > 0
    && !!input.name.trim() && !!input.unit.trim() && Number.isFinite(input.quantity) && input.quantity > 0;
}

/** A material request always submits one fixed shortage line, including unlisted material. */
export function materialPurchaseLines<T extends { catalogItemId: number | null; quantity: number }>(
  items: T[], linked: boolean, catalogItemId: number | undefined, quantity: number,
): T[] {
  if (!linked) return items;
  if (catalogItemId == null) return items.length === 1 ? [{ ...items[0], catalogItemId: null, quantity }] : [];
  const selected = items.find(item => item.catalogItemId === catalogItemId);
  return selected ? [{ ...selected, quantity }] : [];
}
