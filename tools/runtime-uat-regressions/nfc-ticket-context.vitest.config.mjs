import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default {
  ...base,
  test: { ...base.test, include: ["server/tests/nfcTicketContext.test.tsx"] },
};
