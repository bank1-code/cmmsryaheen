import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default {
  ...base,
  test: { ...base.test, include: [
    "server/tests/reportsOpenCountUi.test.tsx",
    "server/tests/reportTicketStatusFilters.test.ts",
    "server/tests/ticketClosureReportReaders.test.ts",
    "server/tests/maintenanceClosureEventsUi.test.tsx",
    "server/tests/ticketsInboxTerminalFilters.test.ts",
  ] },
};
