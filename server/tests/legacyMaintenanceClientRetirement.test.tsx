import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { Router as LocationRouter, Route, Switch } from "wouter";
import { describe, expect, it, vi } from "vitest";

const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function importedNames(ast: ts.SourceFile) {
  return ast.statements.filter(ts.isImportDeclaration).flatMap(node => {
    const bindings = node.importClause?.namedBindings;
    return [node.importClause?.name?.text, ...(bindings && ts.isNamedImports(bindings) ? bindings.elements.map(value => value.name.text) : [])].filter(Boolean) as string[];
  });
}
function evaluate(code: string, scope: object) {
  return vm.runInNewContext(ts.transpileModule(`(${code})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText, { React, ...scope });
}
const app = parse("client/src/App.tsx");
const router = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "Router")!;
const page = (name: string) => () => <article data-page={name}>{name}</article>;
const ActualRouter = evaluate(router.getText(app), {
  ...Object.fromEntries(importedNames(app).map(name => [name, page(name)])), Route, Switch,
  DashboardLayout: ({ children }: any) => <>{children}</>, YourWorkReturnBar: () => null, CatalogRoute: page("CatalogRoute"),
});
function renderPath(path: string) {
  return renderToStaticMarkup(<LocationRouter hook={() => [path, vi.fn()] as any}><ActualRouter /></LocationRouter>);
}

describe("legacy preventive/predictive client retirement", () => {
  it.each(["/preventive", "/preventive/120001", "/preventive-maintenance", "/reports/preventive", "/predictive", "/predictive/120001"])("closes the actual application route %s", path => {
    expect(renderPath(path)).toContain('data-page="NotFound"');
  });
  it.each([
    ["/scheduled-maintenance", "ScheduledMaintenance"],
    ["/scheduled-maintenance/my-tasks", "MyTasksPage"],
    ["/scheduled-maintenance/warehouse-requests", "WarehouseRequestsPage"],
    ["/scheduled-maintenance/reports", "Pmv2MaintenanceReports"],
    ["/assets", "Assets"], ["/assets/history", "AssetHistory"], ["/assets/metrics", "AssetMetrics"],
    ["/inspection-dashboard", "Dashboard"], ["/reports/section-report", "SectionReport"],
    ["/inventory", "Inventory"], ["/purchase-orders", "PurchaseOrders"], ["/tickets", "Tickets"],
  ])("preserves the actual independent route %s", (path, name) => {
    expect(renderPath(path)).toContain(`data-page="${name}"`);
  });
  it("removes retired sidebar entries while retaining current scheduled maintenance entries and roles", () => {
    const ast = parse("client/src/components/layout/DashboardLayout.tsx");
    let source = "";
    for (const statement of ast.statements) if (ts.isVariableStatement(statement)) {
      const node = statement.declarationList.declarations.find(value => value.name.getText(ast) === "NAV_SECTIONS");
      if (node?.initializer) source = node.initializer.getText(ast);
    }
    const sections = evaluate(source, {
      ...Object.fromEntries(importedNames(ast).map(name => [name, () => null])),
      RETURNS_CENTER_SUPPLIER_ROLES: [], SYSTEM_USAGE_PATH: "/system-usage",
    });
    const items = sections.flatMap((section: any) => section.items);
    expect(items.some((item: any) => /^\/(preventive|predictive)(\/|$)/.test(item.path) || item.path === "/reports/preventive")).toBe(false);
    expect(items.map((item: any) => item.path)).toEqual(expect.arrayContaining([
      "/scheduled-maintenance", "/scheduled-maintenance/my-tasks", "/scheduled-maintenance/warehouse-requests", "/scheduled-maintenance/reports",
    ]));
    expect(items.find((item: any) => item.path === "/scheduled-maintenance/warehouse-requests").roles).toContain("warehouse");
    expect(items.find((item: any) => item.path === "/scheduled-maintenance/my-tasks").roles).toContain("technician");
  });
  it("has no remaining sole-legacy client implementation or stale imports", () => {
    for (const file of [
      "client/src/pages/preventive/PreventiveMaintenance.tsx", "client/src/pages/preventive/PMExecution.tsx",
      "client/src/components/preventive/PMPlansPanel.tsx", "client/src/components/preventive/BranchTree.tsx",
      "client/src/pages/reports/PreventiveReport.tsx",
    ]) expect(existsSync(file), file).toBe(false);
    expect(readFileSync("client/src/App.tsx", "utf8")).not.toMatch(/import .*\b(?:PreventiveMaintenance|PreventiveReport)\b/);
  });
});
