import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export const files = [
  "server/tests/yourWork.test.ts", "server/tests/yourWorkPurchases.test.ts", "server/tests/yourWorkPmv2.test.ts",
  "server/tests/yourWorkAggregation.test.ts", "server/tests/yourWorkOperations.test.ts", "server/tests/yourWorkTicketMaterials.test.ts",
  "server/tests/ticketUiRules.test.ts", "server/tests/parentTicketCompletion.test.tsx",
  "server/tests/ticketClosureReportReaders.test.ts", "server/tests/technicianClosureClassification.test.ts",
  "server/tests/maintenanceClosureEventsUi.test.tsx",
  "server/tests/dashboardOverview.test.ts", "server/tests/dashboardAccess.test.ts", "server/tests/dashboardReader.test.ts",
  "server/tests/dashboardSnapshots.test.ts", "server/tests/dashboardWorkUi.test.ts",
];
export default { ...base, test: { ...base.test, cache: false, include: files } };
