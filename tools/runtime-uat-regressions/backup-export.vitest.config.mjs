import base from "../documents-center-perf/vitest.config.mjs";
import { defineConfig } from "vitest/config";
export default defineConfig({
  ...base,
  test: { ...base.test, include: ["server/tests/backupPartialExport.test.tsx", "server/tests/businessMediaAccess.test.ts", "server/tests/businessResourceBoundary.test.ts"] },
});
