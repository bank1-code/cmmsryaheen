import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import vm from "node:vm";
import ts from "typescript";
import { MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT } from "../../shared/roles";

describe("department task plan refresh", () => {
  it("invalidates stale plan data before awaiting both affected reads", () => {
    const page = readFileSync(resolve(process.cwd(), "client/src/pages/tickets/TicketDetail.tsx"), "utf8");
    const start = page.indexOf("const refreshDepartmentPlan = async () =>");
    const end = page.indexOf("const createDepartmentTaskMut", start);
    const block = page.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(block.indexOf("await utils.tickets.departmentPlan.invalidate({ ticketId })")).toBeLessThan(block.indexOf("await Promise.all([refetch(), refetchDepartmentPlan()])"));
  });
});

describe("active department plan retains historical work", () => {
  const page = readFileSync(resolve(process.cwd(), "client/src/pages/tickets/TicketDetail.tsx"), "utf8");
  const ast = ts.createSourceFile("TicketDetail.tsx", page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback: ts.ArrowFunction | undefined;
  function find(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "departmentPlan.departments.map") callback = node.arguments[0] as ts.ArrowFunction;
    ts.forEachChild(node, find);
  }
  find(ast);
  const statements = (callback!.body as ts.Block).statements;
  const decision = statements.findIndex(statement => ts.isIfStatement(statement) && statement.expression.getText(ast).includes("deptTasks.length"));
  // Execute the real render decision, before the remaining JSX needs UI hooks.
  const prefix = statements.slice(0, decision + 1).map(statement => statement.getText(ast)).join("\n");
  const code = ts.transpileModule(`(dept => { ${prefix}; return "render"; })`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  it.each([
    { department: DEPT.CONSTRUCTION, status: "completed", tasks: [], expected: null },
    { department: DEPT.CONSTRUCTION, status: "completed", tasks: [{ ticketDepartmentId: 10 }], expected: "render" },
    { department: DEPT.CONSTRUCTION, status: "completed", tasks: [{ ticketDepartmentId: 20 }], expected: null },
    { department: DEPT.CONSTRUCTION, status: "active", tasks: [], expected: "render" },
    { department: DEPT.GENERAL, status: "completed", tasks: [], expected: "render" },
    { department: DEPT.IT, status: "completed", tasks: [], expected: "render" },
  ])("shows only the appropriate card for %j without changing its history", ({ department, status, tasks, expected }) => {
    expect(decision).toBeGreaterThan(-1);
    const plan = { tasks }, before = structuredClone(plan);
    const renderDecision = vm.runInNewContext(code, { users: [], departmentPlan: plan, MAINTENANCE_RESPONSIBLE_DEPARTMENT: DEPT });
    expect(renderDecision({ id: 10, department, status, responsibleManagerId: 99 })).toBe(expected);
    expect(plan).toEqual(before);
  });
});
