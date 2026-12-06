import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { initTRPC } from "@trpc/server";
import { Router as LocationRouter, Route, Switch } from "wouter";
import { describe, expect, it, vi } from "vitest";

const parse = (path: string, jsx = false) => ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
function evaluate(code: string, scope: object) {
  return vm.runInNewContext(ts.transpileModule(`(${code})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText, { React, ...scope });
}
function importedNames(ast: ts.SourceFile) {
  return ast.statements.filter(ts.isImportDeclaration).flatMap(node => {
    const names = node.importClause?.namedBindings;
    return [node.importClause?.name?.text, ...(names && ts.isNamedImports(names) ? names.elements.map(element => element.name.text) : [])].filter(Boolean) as string[];
  });
}
function initializer(ast: ts.SourceFile, name: string) {
  for (const statement of ast.statements) if (ts.isVariableStatement(statement)) {
    const value = statement.declarationList.declarations.find(node => node.name.getText(ast) === name)?.initializer;
    if (value) return value.getText(ast);
  }
  throw Error(`Missing real declaration ${name}`);
}
const apiAst = parse("server/routers/index.ts");
const t = initTRPC.create();
const apiScope = Object.fromEntries(importedNames(apiAst).map(name => [name,
  name === "router" ? t.router : /^create.*Router$/.test(name)
    ? () => t.router({ retirementFixture: t.procedure.query(() => name) })
    : t.router({ retirementFixture: t.procedure.query(() => name) }),
]));
// Build the actual application registry with inert surviving modules. No application
// DB/env/routers are imported: a missing old namespace must fail at tRPC routing.
const registeredApi = evaluate(initializer(apiAst, "appRouter"), apiScope);
const appAst = parse("client/src/App.tsx", true);
const routerFunction = appAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "Router")!;
const page = (name: string) => () => <article data-page={name}>{name}</article>;
const appScope = Object.fromEntries(importedNames(appAst).map(name => [name, page(name)]));
const ActualPageRouter = evaluate(routerFunction.getText(appAst), {
  ...appScope, Route, Switch,
  DashboardLayout: ({ children }: any) => <>{children}</>,
  YourWorkReturnBar: () => null, CatalogRoute: page("CatalogRoute"),
});
function renderPath(path: string) {
  return renderToStaticMarkup(<LocationRouter hook={() => [path, vi.fn()] as any}><ActualPageRouter /></LocationRouter>);
}

describe("retired project module is not reachable", () => {
  it.each(["/construction", "/construction/tickets", "/construction/projects", "/construction/projects/new", "/construction/projects/120001", "/construction/projects/120001/edit", "/construction/reports"])("renders the real application fallback for %s", path => {
    expect(renderPath(path)).toContain('data-page="NotFound"');
  });
  it.each(["owner", "admin", "observer", "warehouse", "technician", "construction_procurement_manager"])("cannot call old project RPC paths as %s", async role => {
    const caller = registeredApi.createCaller({ user: { id: 7, role, isActive: 1 } });
    for (const path of [["projects", "list"], ["projects", "create"], ["tasks", "changeStatus"], ["reports", "budgetSummary"], ["automations", "create"]]) {
      await expect(caller.construction[path[0]][path[1]]({ id: 120001, projectId: 120001, status: "completed" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(registeredApi._def.procedures).not.toHaveProperty("construction.projects.list");
  });
  it.each([["/inventory", "Inventory"], ["/purchase-orders", "PurchaseOrders"], ["/scheduled-maintenance", "ScheduledMaintenance"], ["/reports", "Reports"]])("retains the real route registration %s", (path, component) => {
    expect(renderPath(path)).toContain(`data-page="${component}"`);
  });
  it.each(["inventory", "purchaseOrders", "tickets", "pmv2", "reports"])("retains the independent %s API namespace", async namespace => {
    expect(await registeredApi.createCaller({})[namespace].retirementFixture()).toBeTruthy();
  });
  it("removes project entries and the retired role from active sidebar definitions", () => {
    const ast = parse("client/src/components/layout/DashboardLayout.tsx", true);
    const scope = Object.fromEntries(importedNames(ast).map(name => [name, () => null]));
    const navigation = evaluate(initializer(ast, "NAV_SECTIONS"), {
      ...scope, RETURNS_CENTER_SUPPLIER_ROLES: [], SYSTEM_USAGE_PATH: "/system-usage",
    });
    const items = navigation.flatMap((section: any) => section.items);
    expect(items.some((item: any) => item.path.startsWith("/construction"))).toBe(false);
    expect(items.some((item: any) => item.roles?.includes("construction_procurement_manager"))).toBe(false);
    expect(navigation.some((section: any) => section.roles?.includes("construction_procurement_manager"))).toBe(false);
    expect(items.map((item: any) => item.path)).toEqual(expect.arrayContaining(["/inventory", "/tickets", "/purchase-orders", "/scheduled-maintenance"]));
  });
  it("removes the scheduled project writer while leaving other scheduled jobs registered", () => {
    const startup = readFileSync("server/_core/index.ts", "utf8");
    expect(startup).not.toContain("runConstructionAutomation");
    expect(existsSync("server/jobs/construction-automation.ts")).toBe(false);
    expect(startup).toContain("runPmv2SchedulerJob");
    expect(startup).toContain("runBackupCleanupJob");
    expect(startup).toContain("runTechnicianOverdueJob");
  });
  it("removes active project schema definitions and keeps the interrupted-work archive", () => {
    expect(readFileSync("drizzle/schema.ts", "utf8")).not.toContain("export const constructionProjects");
    expect(existsSync("docs/construction-retirement/2026-12-07/schema.ts.before-project-drop.txt")).toBe(true);
    expect(existsSync("output/construction-retirement-20261207/interrupted-ui-work/manifest.json")).toBe(true);
    for (const path of ["server/routers/construction/index.ts", "client/src/pages/construction/ProjectDetail.tsx", "client/src/pages/construction/ProjectGantt.tsx", "client/src/components/construction/ConstructionDetailModal.tsx"])
      expect(existsSync(path), path).toBe(false);
  });
});
