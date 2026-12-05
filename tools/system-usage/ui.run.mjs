import { startVitest } from "vitest/node";
import base from "../maintenance-team-tickets/execution-vitest.config.mjs";
const files = ["server/tests/systemUsageTracker.test.ts", "server/tests/systemUsageUi.test.tsx"];
const run = await startVitest("test", files, { config: false, watch: false }, { ...base, test: { ...base.test, include: files } });
process.exitCode = !run || run.state.getFiles().length !== files.length || run.state.getFiles().some(file => file.result?.state === "fail") || run.state.getUnhandledErrors().length ? 1 : 0;
await run?.close();
