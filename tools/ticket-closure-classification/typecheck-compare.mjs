import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ts from "typescript";
const root = process.cwd();
const key = name => path.resolve(root, name).replaceAll("\\", "/").toLowerCase();
const gitPaths = args => execFileSync("git", [...args, "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const modified = gitPaths(["diff", "--name-only", "--diff-filter=ACMR"]).filter(name => /\.[cm]?tsx?$/.test(name));
const added = new Set(gitPaths(["ls-files", "--others", "--exclude-standard"]).map(key));
const original = new Map(modified.map(name => [key(name), execFileSync("git", ["show", `HEAD:${name.replaceAll("\\", "/")}`], { cwd: root, encoding: "utf8" })]));
const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
function check(baseline) {
  const host = ts.createCompilerHost(parsed.options);
  const get = host.getSourceFile.bind(host);
  if (baseline) host.getSourceFile = (name, version, error, fresh) => original.has(key(name))
    ? ts.createSourceFile(name, original.get(key(name)), version, true) : get(name, version, error, fresh);
  const program = ts.createProgram(parsed.fileNames.filter(name => !baseline || !added.has(key(name))), { ...parsed.options, incremental: false }, host);
  return ts.getPreEmitDiagnostics(program).map(d => ({
    key: `${d.file ? key(d.file.fileName) : ""}|${d.code}|${ts.flattenDiagnosticMessageText(d.messageText, " ")}`,
    text: `${d.file ? path.relative(root, d.file.fileName) : "config"}:${d.file && d.start != null ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0} TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`,
  }));
}
const before = check(true);
global.gc?.();
const after = check(false);
const available = new Map();
for (const d of before) available.set(d.key, (available.get(d.key) ?? 0) + 1);
const introduced = after.filter(d => {
  const left = available.get(d.key) ?? 0;
  if (left) { available.set(d.key, left - 1); return false; }
  return true;
});
const result = { baseline: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), before: before.length, after: after.length, introduced: introduced.map(d => d.text) };
const destination = path.join(root, "docs/ticket-closure-classification/TYPECHECK.json");
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result));
if (introduced.length) process.exitCode = 1;
