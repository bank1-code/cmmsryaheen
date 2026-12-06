import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default {
  ...base,
  test: { ...base.test, include: [
    "server/tests/technicianPerformanceBatch.test.ts",
    "server/tests/technicianClosureClassification.test.ts",
  ] },
};
