import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default {
  ...base,
  test: {
    ...base.test,
    include: [
      "server/tests/legacyMaintenanceClientRetirement.test.tsx",
      "server/tests/legacyMaintenanceSurvivingPages.test.tsx",
      "server/tests/pmv2ReplacementUi.test.ts",
      "server/tests/warehouseRequestMetaUi.test.tsx",
    ],
  },
};
