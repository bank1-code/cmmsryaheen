import { startVitest } from "vitest/node";
import config, { files } from "./vitest.config.mjs";
const context = await startVitest("test", [], { config: false, watch: false, cache: false }, config);
const failed = !context || context.state.getFiles().length !== files.length ||
  context.state.getFiles().some(file => file.result?.state === "fail") || context.state.getUnhandledErrors().length;
await context?.close();
process.exitCode = failed ? 1 : 0;
