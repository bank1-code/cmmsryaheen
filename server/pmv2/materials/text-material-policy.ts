/** Text needs are request identities, never surrogate Catalog identities. */
export function textMaterialUnit(value: unknown): string {
  const unit = typeof value === "string" ? value.trim() : "";
  if (!unit || unit.length > 50) throw new Error("حدد وحدة المادة النصية بوضوح قبل إرسال الاحتياج");
  return unit;
}

/** A text PO may only be created atomically for the selected request, in its unit. */
export function assertTextMaterialPurchase(input: {
  catalogItemId?: number | null;
  requestedUnit: unknown;
  purchaseUnit: unknown;
}) {
  if (input.catalogItemId != null) throw new Error("الاحتياج النصي لا يقبل ربط صنف كتالوج أثناء إنشائه");
  const unit = textMaterialUnit(input.requestedUnit);
  if (textMaterialUnit(input.purchaseUnit) !== unit)
    throw new Error("وحدة بند الشراء لا تطابق وحدة احتياج المواد؛ راجع الكمية والوحدة قبل الحفظ");
  return unit;
}
