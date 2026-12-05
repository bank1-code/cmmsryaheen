import { startVitest } from "vitest/node";
import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
const requested = process.argv.slice(2);
const files = requested.length
  ? requested
  : [
      "server/tests/seniorLinkedPurchaseReadScope.test.ts",
      "server/tests/seniorLinkedPurchaseProjection.test.ts",
      "server/tests/seniorLinkedPurchaseUi.test.tsx",
      "server/tests/seniorSupplierReturnPurchaseRead.test.ts",
      "server/tests/businessMediaAccess.test.ts",
      "server/tests/purchasePdfApproval.test.ts",
      "server/tests/seniorSupplyTracking.test.tsx",
      "server/tests/supplierReturnFollowupList.test.ts",
      "server/tests/legacyPricingBatchReadScope.test.ts",
      "server/tests/unifiedPricingBundleApproval.test.ts",
    ];
const test = await startVitest(
  "test",
  files,
  { config: false, watch: false, cache: false },
  { ...base, test: { ...base.test, include: files } }
);
process.exitCode =
  !test ||
  test.state.getFiles().length !== files.length ||
  test.state.getUnhandledErrors().length ||
  test.state.getFiles().some(f => f.result?.state === "fail")
    ? 1
    : 0;
await test?.close();
