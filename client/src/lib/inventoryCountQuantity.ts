/** Preserve zero and fractional physical counts; never coerce missing/invalid input to zero. */
export function parseInventoryCountQuantity(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const quantity = Number(value);
  return Number.isFinite(quantity) && quantity >= 0 ? quantity : undefined;
}
