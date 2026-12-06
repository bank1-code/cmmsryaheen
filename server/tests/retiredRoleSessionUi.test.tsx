import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { CONSTRUCTION_ROLE_RETIRED_MESSAGE } from "../../shared/construction-retirement";

const path = "client/src/components/layout/DashboardLayout.tsx";
const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const actual = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "DashboardLayout")!;
const code = ts.transpileModule(`(${actual.getText(ast).replace(/^export default /, "")})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function fixture(values: Record<string, unknown> = {}) {
  const logout = vi.fn().mockResolvedValue(undefined);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const callbacks: Array<() => unknown> = [];
  const Layout = vm.runInNewContext(code, {
    React, useState: React.useState, useEffect: React.useEffect,
    useAuth: () => ({ loading: false, user: null, error: null, logout, refresh, ...values }),
    localStorage: { getItem: () => null }, SIDEBAR_WIDTH_KEY: "width", DEFAULT_WIDTH: 268,
    CONSTRUCTION_ROLE_RETIRED_MESSAGE, toast: { error: vi.fn() },
    Button: ({ onClick, children }: any) => { callbacks.push(onClick); return <button>{children}</button>; },
    DashboardLayoutSkeleton: () => <p>loading sentinel</p>,
    Login: () => <p>login sentinel</p>,
    SidebarProvider: ({ children }: any) => <>{children}</>,
    DashboardLayoutContent: ({ children }: any) => <>{children}</>,
  });
  return { html: renderToStaticMarkup(<Layout><p>private sentinel</p></Layout>), logout, refresh, callbacks };
}
describe("retired account session message", () => {
  it.each([null, { id: 7, role: "construction_procurement_manager" }])("blocks private layout for a retired error even with cached user %j", user => {
    const result = fixture({ user, error: new Error(CONSTRUCTION_ROLE_RETIRED_MESSAGE) });
    expect(result.html).toContain(CONSTRUCTION_ROLE_RETIRED_MESSAGE);
    expect(result.html).toContain("تسجيل الخروج للدخول بحساب آخر");
    expect(result.html).not.toContain("private sentinel");
    expect(result.logout).not.toHaveBeenCalled();
    expect(result.refresh).not.toHaveBeenCalled();
  });
  it("logs out only on the explicit account switch action", async () => {
    const result = fixture({ error: new Error(CONSTRUCTION_ROLE_RETIRED_MESSAGE) });
    result.callbacks[0]();
    await Promise.resolve();
    expect(result.logout).toHaveBeenCalledTimes(1);
    expect(result.refresh).not.toHaveBeenCalled();
  });
  it.each([["network", "تعذر الاتصال بالخادم"], ["rate_limit", "طلبات كثيرة خلال وقت قصير"], ["dependency", "تعذر التحقق من الجلسة مؤقتًا"]])("retains %s retry without false logout", (authFailureKind, message) => {
    const result = fixture({ authFailureKind, error: new Error("temporary") });
    expect(result.html).toContain(message);
    expect(result.html).not.toContain(CONSTRUCTION_ROLE_RETIRED_MESSAGE);
    result.callbacks[0]();
    expect(result.refresh).toHaveBeenCalledTimes(1);
    expect(result.logout).not.toHaveBeenCalled();
  });
  it("retains ordinary loading, signed-out and active-account layout behavior", () => {
    expect(fixture({ loading: true }).html).toContain("loading sentinel");
    expect(fixture().html).toContain("login sentinel");
    expect(fixture({ user: { id: 1, role: "owner" } }).html).toContain("private sentinel");
  });
});
