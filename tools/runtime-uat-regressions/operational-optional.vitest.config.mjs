import { defineConfig } from "vitest/config";
import base from "./operational-prepared.vitest.config.mjs";
export default defineConfig({ ...base, test: { ...base.test, include: [...base.test.include,
  "server/tests/operationalOptionalCatalog.test.ts",
] } });
