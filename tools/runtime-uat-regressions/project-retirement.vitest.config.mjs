import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
export default { ...base, test: { ...base.test, include: ["server/tests/projectModuleRetirement.test.tsx", "server/tests/projectSchemaRetirement.test.ts", "server/tests/retiredRoleSessionUi.test.tsx"] } };
