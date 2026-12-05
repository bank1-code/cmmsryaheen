import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@shared": path.resolve("shared"), "@": path.resolve("client/src") } },
  test: { environment: "node", include: ["server/tests/catalogMode.test.ts"], pool: "forks", poolOptions: { forks: { singleFork: true } } },
});
