import test from "node:test";
import assert from "node:assert/strict";
import { optionalCatalogReference } from "../_core/catalog-optional-references.ts";
import { validateCatalogItemDecision } from "../_core/catalog-item-decision.ts";

test("manual purchase and receipt keep no invented catalog identity", () => {
  assert.equal(optionalCatalogReference(false, undefined, undefined), null);
  assert.equal(optionalCatalogReference(false, null, null), null);
  assert.equal(validateCatalogItemDecision({ itemName: "مادة يدوية" }, null, false).ok, true);
});
test("stale clients cannot attach a new catalog identity while hidden", () => {
  assert.throws(() => optionalCatalogReference(false, 17, null));
  assert.throws(() => optionalCatalogReference(false, 18, 17));
});
test("omitting a historical reference preserves it rather than erasing it", () => {
  assert.equal(optionalCatalogReference(false, undefined, 17), 17);
  assert.equal(optionalCatalogReference(false, null, 17), 17);
  assert.equal(optionalCatalogReference(false, 17, 17), 17);
});
test("catalog mode retains existing decision and relationship behavior", () => {
  assert.equal(optionalCatalogReference(true, 18, 17), 18);
  assert.equal(optionalCatalogReference(true, null, 17), null);
  assert.equal(validateCatalogItemDecision({ itemName: "مادة" }).ok, false);
  assert.equal(validateCatalogItemDecision({ itemName: "مادة", isNewCatalogItem: true }).ok, true);
});
test("manual mode never permits contradictory or changed inherited receipt identity", () => {
  assert.equal(validateCatalogItemDecision({ itemName: "مادة", linkedItemId: 18 }, 17, false).ok, false);
  assert.equal(validateCatalogItemDecision({ itemName: "مادة", linkedItemId: 17, isNewCatalogItem: true }, 17, false).ok, false);
});
