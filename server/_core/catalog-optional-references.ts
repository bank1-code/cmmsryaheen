/** Preserve an existing identity while refusing new catalog links in manual mode. */
export function optionalCatalogReference(
  enabled: boolean,
  submitted: number | null | undefined,
  inherited: number | null | undefined,
): number | null {
  const previous = inherited == null ? null : Number(inherited);
  const next = submitted == null ? null : Number(submitted);
  if (!enabled) {
    if (next !== null && next !== previous) throw new Error("إنشاء ارتباط جديد بالكتالوج غير متاح في وضع الإدخال اليدوي");
    return previous;
  }
  return next;
}
