import base from "../documents-center-perf/vitest.config.mjs";
import { defineConfig } from "vitest/config";
export default defineConfig({
  ...base,
  test: { ...base.test, include: ["server/tests/constructionRoleRetirement.test.ts", "server/tests/authz.test.ts", "server/tests/dailySession.test.ts", "server/tests/businessRolesGuard.test.ts", "server/tests/businessResourceBoundary.test.ts", "server/tests/businessMediaAccess.test.ts", "server/tests/ownerAdminLegacyModules.test.ts"] },
});
