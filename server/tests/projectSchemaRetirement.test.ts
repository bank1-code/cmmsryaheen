import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { getTableName } from "drizzle-orm";
import * as schema from "../../drizzle/schema";
import * as relations from "../../drizzle/relations";
import { describe, expect, it } from "vitest";

const archive = "docs/construction-retirement/2026-12-07/";
function source(path: string) {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}
function projectStatement(statement: ts.Statement, ast: ts.SourceFile) {
  return ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => declaration.name.getText(ast).startsWith("construction"));
}
function tables(ast: ts.SourceFile) {
  return ast.statements.filter(ts.isVariableStatement).flatMap(statement =>
    statement.declarationList.declarations.flatMap(declaration => {
      const call = declaration.initializer;
      if (!call || !ts.isCallExpression(call) || call.expression.getText(ast) !== "mysqlTable" || !ts.isStringLiteral(call.arguments[0])) return [];
      return [{ exportName: declaration.name.getText(ast), tableName: call.arguments[0].text }];
    }));
}

describe("active schema after physical project retirement", () => {
  it("archives the exact previous code schema and relations with verified hashes", () => {
    const manifest = JSON.parse(readFileSync(`${archive}schema-archive-manifest.json`, "utf8").replace(/^\uFEFF/, ""));
    expect(manifest.database_changes_by_this_agent).toBe(0);
    for (const file of manifest.files) {
      expect(createHash("sha256").update(readFileSync(file.archive)).digest("hex").toUpperCase()).toBe(file.sha256);
    }
  });
  it("removes exactly sixteen project tables and preserves the verified schema snapshot before subsequent legacy PM retirement", () => {
    const before = source(`${archive}schema.ts.before-project-drop.txt`);
    const after = source("docs/maintenance-retirement/2026-12-07/drizzle__schema.ts.before-retirement.txt");
    const laterRetirement = JSON.parse(readFileSync("docs/maintenance-retirement/2026-12-07/manifest.json", "utf8"));
    const removed = tables(before).filter(table => table.exportName.startsWith("construction"));
    expect(removed).toHaveLength(16);
    expect(after.statements.map(statement => statement.getText(after))).toEqual(before.statements.filter(statement => !projectStatement(statement, before)).map(statement => statement.getText(before)));
    for (const { exportName, tableName } of removed) {
      expect(schema).not.toHaveProperty(exportName);
      expect(tables(after).some(table => table.tableName === tableName)).toBe(false);
    }
    for (const { exportName, tableName } of tables(before).filter(table => !table.exportName.startsWith("construction"))) {
      if ((schema as any)[exportName]) expect(getTableName((schema as any)[exportName]), exportName).toBe(tableName);
      else expect(laterRetirement.tables).toContainEqual({ exportName, tableName });
    }
    expect(schema.userRoles).toContain("construction_procurement_manager");
  });
  it("evaluates surviving relations and preserves their definitions without project imports", () => {
    const before = source(`${archive}relations.ts.before-project-drop.txt`);
    const after = source("drizzle/relations.ts");
    const declarations = (ast: ts.SourceFile) => ast.statements.filter(statement => !ts.isImportDeclaration(statement) && !projectStatement(statement, ast)).map(statement => statement.getText(ast));
    expect(declarations(after)).toEqual(declarations(before));
    expect(Object.keys(relations).sort()).toEqual(["inventoryTransactionsRelations", "purchaseOrderItemsRelations", "purchaseOrdersRelations", "warehouseReceiptItemsRelations"]);
    expect(readFileSync("drizzle/relations.ts", "utf8")).not.toContain("construction");
  });
});
