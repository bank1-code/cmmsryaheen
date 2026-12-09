import { describe, expect, it } from "vitest";
import { parseInventoryCountQuantity } from "../../client/src/lib/inventoryCountQuantity";

describe("physical count entry", () => {
  it.each(["", " ", "-1", "-0.001", "NaN", "Infinity", "1piece", "1.2.3"])("rejects invalid count %j instead of saving zero", value => {
    expect(parseInventoryCountQuantity(value)).toBeUndefined();
  });
  it.each([["0", 0], ["0.125", 0.125], ["3", 3], [" 4.5 ", 4.5]] as const)("preserves valid physical count %j", (value, quantity) => {
    expect(parseInventoryCountQuantity(value)).toBe(quantity);
  });
});
