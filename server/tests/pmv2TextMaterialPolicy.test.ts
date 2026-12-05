import { describe, expect, it } from "vitest";
import { assertTextMaterialPurchase, textMaterialUnit } from "../pmv2/materials/text-material-policy";

describe("text material purchase identity", () => {
  it("requires an explicit bounded unit; an unlisted description is not a stock identity", () => {
    expect(textMaterialUnit("  متر  ")).toBe("متر");
    for (const value of [undefined, null, " ", "a".repeat(51), 1]) expect(() => textMaterialUnit(value)).toThrow();
  });
  it("preserves a text request's unit and forbids a fabricated catalog identity", () => {
    expect(assertTextMaterialPurchase({ catalogItemId: null, requestedUnit: "حبة", purchaseUnit: " حبة " })).toBe("حبة");
    expect(() => assertTextMaterialPurchase({ catalogItemId: 123, requestedUnit: "حبة", purchaseUnit: "حبة" })).toThrow();
    expect(() => assertTextMaterialPurchase({ requestedUnit: "حبة", purchaseUnit: "علبة" })).toThrow();
    expect(() => assertTextMaterialPurchase({ requestedUnit: "حبة", purchaseUnit: undefined })).toThrow();
  });
});
