import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Execute only the production functions; never import the DB/environment modules.
function productionFunction(relativePath, name) {
  const source = ts.createSourceFile(relativePath, readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration, `Missing production function: ${name}`);
  return ts.transpileModule(`(${declaration.getText(source).replace(/^export\s+/, "")})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const pricingBundleApprovalNotificationPath = vm.runInNewContext(productionFunction("shared/delegate-pricing-bundles.ts", "pricingBundleApprovalNotificationPath"));
const createNotificationSource = productionFunction("server/_core/db/notifications.ts", "createNotification");

async function pushedLinks(data, reviewer = false) {
  const pushed = [];
  const db = {
    insert: () => ({ values: async () => [{ insertId: 0 }] }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => reviewer ? [{ reviewedById: 61 }] : [] }) }) }),
  };
  const createNotification = vm.runInNewContext(createNotificationSource, {
    getDb: async () => db,
    getUserById: async id => ({ role: id === 61 ? "food_warehouse_manager" : "admin" }),
    APP_ROLE: { SENIOR_MANAGEMENT: "senior_management" },
    IT_TICKET_ARRIVAL_EVENT: "it_ticket_arrival",
    isItTeamRole: role => role === "it_manager" || role === "it_member",
    notifications: {}, purchaseOrders: { id: "id", reviewedById: "reviewedById" },
    eq: () => undefined,
    queueNotificationTranslation: () => assert.fail("No translation work expected in link tests"),
    getWebPush: async () => ({ sendPushToUser: async (id, payload) => { pushed.push({ id, url: payload.url }); } }),
    pricingBundleApprovalNotificationPath,
    console,
  });
  await createNotification({ userId: 11, title: "Test", message: "Test", ...data });
  await new Promise(resolve => setImmediate(resolve));
  return pushed;
}

test("DPB push opens the selected bundle, including when a related PR or ticket exists", async () => {
  for (const parents of [{}, { relatedPoId: 300566 }, { relatedPoId: 300566, relatedTicketId: 72 }]) {
    assert.deepEqual(await pushedLinks({ eventKey: "dpb_approval:120059", ...parents }), [
      { id: 11, url: "/delegate-pricing-bundles?approval=120059" },
    ]);
  }
});

test("ordinary pushes preserve ticket, then purchase order, then inbox priority", async () => {
  for (const [data, url] of [
    [{ relatedTicketId: 72, relatedPoId: 300566 }, "/tickets/72"],
    [{ eventKey: "it_ticket_arrival", relatedTicketId: 72 }, "/tickets/72"],
    [{ relatedPoId: 300566 }, "/purchase-orders/300566"],
    [{}, "/notifications"],
  ]) assert.deepEqual(await pushedLinks(data), [{ id: 11, url }]);
});

test("invalid DPB keys retain the ordinary notification target", async () => {
  for (const eventKey of ["dpb_approval:0", "dpb_approval:-1", "dpb_approval:12/../1", "dpb_approval:999999999999999999", "dpb_approval:12:extra", "other_event"]) {
    assert.deepEqual(await pushedLinks({ eventKey, relatedPoId: 300566 }), [{ id: 11, url: "/purchase-orders/300566" }]);
  }
});

test("food warehouse reviewer copy keeps its authorized PR target while the DPB recipient opens the bundle", async () => {
  assert.deepEqual(await pushedLinks({ eventKey: "dpb_approval:120059", relatedPoId: 300566 }, true), [
    { id: 61, url: "/purchase-orders/300566" },
    { id: 11, url: "/delegate-pricing-bundles?approval=120059" },
  ]);
});
