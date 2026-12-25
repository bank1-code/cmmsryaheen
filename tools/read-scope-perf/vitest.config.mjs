import { defineConfig } from "vitest/config";
import previous from "../documents-center-perf/vitest.config.mjs";
export default defineConfig({
  ...previous,
  test: { ...previous.test, include: [...previous.test.include, "server/tests/guidedDemo.test.ts", "server/tests/guidedAccess.test.ts", "server/tests/branchScope.test.ts", "server/tests/readScopePerformance.test.ts", "server/tests/technicianGuard.test.ts", "server/tests/notificationsSummary.test.ts", "server/tests/technicianInbox.test.tsx", "server/tests/devicePush.test.ts", "server/tests/storageMediaLifecycle.test.ts", "server/tests/storageTransfer.test.ts"] },
});
