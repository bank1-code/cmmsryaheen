import { expect, it } from "vitest";
import { fmtDate } from "../../client/src/lib/printInventoryOperationDocuments";

it("keeps inventory event dates in Riyadh and preserves date-only fields", () => {
  const expected = new Date("2026-12-10T00:00:00Z").toLocaleDateString("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh" });
  expect(fmtDate("2026-12-09 23:00:53")).toBe(expected);
  expect(fmtDate(new Date("2026-12-09T23:00:53Z"))).toBe(expected);
  expect(fmtDate("2026-12-10")).toBe(expected);
  expect(fmtDate("invalid")).toBe("—");
  expect(fmtDate(null)).toBe("—");
});
