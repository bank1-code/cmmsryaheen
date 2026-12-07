import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { initTRPC } from "@trpc/server";
import { getTableName } from "drizzle-orm";
import * as schema from "../../drizzle/schema";
import { describe, expect, it } from "vitest";

const archive = "docs/maintenance-retirement/2026-12-07/";
const manifest = JSON.parse(readFileSync(`${archive}manifest.json`, "utf8"));
const expectedTableNames = ["pm_checklist_items", "pm_execution_results", "pm_execution_sessions", "pm_jobs", "pm_main_plans", "pm_material_request_items", "pm_material_requests", "pm_sub_plan_checklist_items", "pm_sub_plans", "pm_work_order_branches", "pm_work_orders", "preventive_plans"];
const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
function names(ast: ts.SourceFile) {
  return ast.statements.filter(ts.isImportDeclaration).flatMap(node => {
    const imports = node.importClause?.namedBindings;
    return imports && ts.isNamedImports(imports) ? imports.elements.map(element => element.name.text) : [];
  });
}
function initializer(ast: ts.SourceFile, name: string) {
  for (const statement of ast.statements) if (ts.isVariableStatement(statement)) {
    const declaration = statement.declarationList.declarations.find(node => node.name.getText(ast) === name);
    if (declaration?.initializer) return declaration.initializer.getText(ast);
  }
  throw Error(`Missing real router declaration ${name}`);
}
function evaluate(code: string, scope: object) {
  return vm.runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, scope);
}
const t = initTRPC.create();
const child = (name: string) => t.router({ preservationFixture: t.procedure.query(() => name) });
const pmv2Ast = parse("server/routers/pmv2/index.ts");
const actualPmv2Registry = evaluate(initializer(pmv2Ast, "pmv2Router"), Object.fromEntries(names(pmv2Ast).map(name => [name, name === "router" ? t.router : child(name)])));
const appAst = parse("server/routers/index.ts");
const actualAppRegistry = evaluate(initializer(appAst, "appRouter"), Object.fromEntries(names(appAst).map(name => [name, name === "router" ? t.router : name === "pmv2Router" ? actualPmv2Registry : /^create.*Router$/.test(name) ? () => child(name) : child(name)])));
function declaredNames(statement: ts.Statement, ast: ts.SourceFile) {
  if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.map(declaration => declaration.name.getText(ast));
  return ts.isTypeAliasDeclaration(statement) ? [statement.name.text] : [];
}
function tables(ast: ts.SourceFile) {
  return ast.statements.filter(ts.isVariableStatement).flatMap(statement => statement.declarationList.declarations.flatMap(declaration => {
    const call = declaration.initializer;
    return call && ts.isCallExpression(call) && call.expression.getText(ast) === "mysqlTable" && ts.isStringLiteral(call.arguments[0])
      ? [{ exportName: declaration.name.getText(ast), tableName: call.arguments[0].text, statement: statement.getText(ast) }] : [];
  }));
}

describe("legacy maintenance retirement without PMV2 changes", () => {
  it.each(["owner", "admin", "observer", "maintenance_manager", "technician", "warehouse"])("old RPC namespaces are not callable by %s", async role => {
    const caller = actualAppRegistry.createCaller({ user: { id: 7, role, isActive: 1 } });
    for (const path of [["preventive", "listPlans"], ["preventive", "createBranch"], ["preventive", "startExecution"], ["preventive", "predictAtRiskAssets"], ["preventive", "getDetectionRateReport"], ["pmPlans", "listMainPlans"], ["pmPlans", "createSubPlan"], ["llm", "predictAtRiskAssets"]]) {
      await expect(caller[path[0]][path[1]]({ id: 1, assetId: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(Object.keys(actualAppRegistry._def.procedures).some(path => /^(preventive|pmPlans|llm)\./.test(path))).toBe(false);
  });
  it.each(["simplified", "organization", "targets", "checklists", "programs", "scheduler", "tasks", "technician", "warehouse", "monitoring", "reports"])("preserves the actual PMV2 %s registry entry", async namespace => {
    expect(await actualAppRegistry.createCaller({}).pmv2[namespace].preservationFixture()).toBeTruthy();
  });
  it("archives exact retired source and schema before removal", () => {
    expect(manifest.database_changes_by_this_agent).toBe(0);
    expect(manifest.tables.map((table: any) => table.tableName).sort()).toEqual(expectedTableNames);
    for (const file of manifest.files) expect(createHash("sha256").update(readFileSync(file.archive)).digest("hex"), file.source).toBe(file.sha256);
  });
  it("removes only the exact twelve legacy tables and ten associated enum/type statements", () => {
    const before = parse(`${archive}drizzle__schema.ts.before-retirement.txt`);
    const after = parse("drizzle/schema.ts");
    expect(manifest.removedSchemaExports).toHaveLength(22);
    const surviving = before.statements.filter(statement => !declaredNames(statement, before).some(name => manifest.removedSchemaExports.includes(name)));
    expect(after.statements.map(statement => statement.getText(after))).toEqual(surviving.map(statement => statement.getText(before)));
    for (const { exportName, tableName } of manifest.tables) {
      expect(schema).not.toHaveProperty(exportName);
      expect(tables(after).some(table => table.tableName === tableName)).toBe(false);
    }
    for (const table of tables(after)) expect(getTableName((schema as any)[table.exportName]), table.exportName).toBe(table.tableName);
    expect(getTableName(schema.assetMetrics)).toBe("asset_metrics");
    expect(getTableName(schema.inspectionResults)).toBe("inspection_results");
    // The live database also has four PMV2 tables maintained outside this
    // Drizzle file. This test protects the 21 actual code definitions exactly.
    expect(tables(before).filter(table => table.tableName.startsWith("pmv2_"))).toHaveLength(21);
    expect(tables(after).filter(table => table.tableName.startsWith("pmv2_"))).toEqual(tables(before).filter(table => table.tableName.startsWith("pmv2_")));
  });
  it("preserves the PMV2 scheduling block and unrelated background jobs while removing three legacy jobs", () => {
    const bootstrap = readFileSync("server/_core/index.ts", "utf8");
    expect(bootstrap).not.toMatch(/runPMAutomationJob|runPMWorkOrderReminderJob|runSlaOverduePushJob/);
    expect(bootstrap).toContain("runPmv2SchedulerJob();");
    expect(bootstrap).toContain("setInterval(runPmv2SchedulerJob, PMV2_ONE_HOUR)");
    expect(bootstrap).toContain("runTechnicianOverdueJob");
    expect(bootstrap).toContain("runBackupCleanupJob");
    expect(readFileSync("server/jobs/pmv2-scheduler.ts", "utf8")).not.toMatch(/preventivePlans|pmWorkOrders|pmSubPlans/);
    for (const path of manifest.deletedSourceFiles) expect(existsSync(path), path).toBe(false);
    expect(readFileSync("server/_core/db/index.ts", "utf8")).not.toMatch(/\.\/preventive|\.\/pmPlans/);
  });
});
