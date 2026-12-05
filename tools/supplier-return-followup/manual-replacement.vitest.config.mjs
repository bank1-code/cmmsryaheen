import { defineConfig } from "vitest/config";
import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default defineConfig({ ...base, test: { ...base.test, include: [
  "server/tests/supplierReturnManualReplacementUi.test.tsx",
  "server/tests/supplierReturnFollowupUi.test.tsx",
  "server/tests/supplierReturnCreatorChoice.test.ts",
  "server/tests/supplierReturnPurchaseBridge.test.ts",
  "server/tests/supplierReturnPricingBridge.test.ts",
  "server/tests/supplierReturnReceiptBridge.test.ts",
  "server/tests/supplierReturnManualReceiptSql.test.ts",
] } });
