import { spawnSync } from "node:child_process";

const zones = process.argv.slice(2);
const worker = `
import { startVitest } from "vitest/node";
import base from "./tools/maintenance-team-tickets/execution-vitest.config.mjs";
const files = ["server/tests/achievementTime.test.tsx", "server/tests/achievementUi.test.ts"];
const runner = await startVitest("test", files, { config: false, watch: false }, { ...base, test: { ...base.test, include: files } });
process.exitCode = !runner || runner.state.getFiles().length !== files.length || runner.state.getFiles().some(file => file.result?.state === "fail") || runner.state.getUnhandledErrors().length ? 1 : 0;
await runner?.close();
`;
for (const zone of zones.length ? zones : ["UTC", "Asia/Riyadh", "America/Los_Angeles", "Asia/Tokyo"]) {
  const result = spawnSync(process.execPath, ["--input-type=module"], {
    input: worker, env: { ...process.env, TZ: zone }, stdio: ["pipe", "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) { process.exitCode = 1; break; }
}
