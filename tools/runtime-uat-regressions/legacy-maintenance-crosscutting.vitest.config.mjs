import base from "../documents-center-perf/vitest.config.mjs";
export default { ...base, test: { ...base.test, include: [
 "server/tests/asset-history.test.ts", "server/tests/legacyMaintenanceCrossCutting.test.ts", "server/tests/ownerAdminLegacyModules.test.ts", "server/tests/businessResourceBoundary.test.ts", "server/tests/businessMediaAccess.test.ts", "server/tests/ticketClosureReportReaders.test.ts",
] } };
