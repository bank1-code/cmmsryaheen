import { describe, it, expect } from "vitest";
import {
  ticket,
  setup,
  materials,
  purchase,
  externalJob,
  countStock,
  type Row,
  type Scenario,
} from "../guided/course";
import { technicianPageAllowed } from "../../shared/technician-policy";

const ids = () => ({
  generation: 2,
  purchase_manager: 5,
  branch: 8,
  asset: 3,
  center: 9,
  place: ["الرياض", "فرع", "جهاز"],
  category: "صيانة",
});
const task = {
  id: 1,
  dept: 2,
  task: 3,
  assignee: 4,
  technician: 4,
  child: 7,
  reportedById: 5,
  responsibleManagerId: 6,
  ticketNumber: "MT-1",
  childNumber: "MT-1-01",
};
const action = (row: Row, scenario: Scenario = "A") =>
  ticket(async () => row, ids(), scenario);
describe("guided course - evidence and handoff", () => {
  it("stops at the first absent prerequisite", async () => {
    expect((await setup(async () => undefined, {}, []))?.path).toBe("/sites");
    expect(
      (
        await setup(
          async q =>
            q.includes("FROM sites") ? { id: 7, name: "a" } : undefined,
          {},
          []
        )
      )?.path
    ).toBe("/sections");
  });
  it("requires a branch assignment for the reporter", async () => {
    const result = await setup(
      async (q, args) => {
        if (q.includes("FROM users")) {
          expect(q).toContain("user_branch_assignments");
          expect(args).toEqual([3, "purchase_manager"]);
          return;
        }
        return { id: 3, name: "s" };
      },
      {},
      ["purchase_manager"]
    );
    expect(result?.path).toBe("/users");
  });
  it("correlates branch, reporter, asset, title, generation and category", async () => {
    const step = await ticket(
      async (q, params) => {
        expect(q).toContain("c.parentTicketId=p.id");
        expect(params).toEqual([5, 8, 3, "TR2-A عطل في جهاز التشغيل", 9]);
        return undefined;
      },
      ids(),
      "A"
    );
    expect(step?.role).toBe("purchase_manager");
  });
  it.each([
    [{ id: 1 }, "افرز البلاغ"],
    [{ id: 1, dept: 2 }, "أنشئ مهمة"],
    [{ ...task, assignee: null }, "أسند المهمة"],
    [{ ...task, child: null }, "حوّل المهمة لبلاغ فرعي"],
    [{ ...task, status: "under_inspection" }, "افحص الجهاز وأرسل النتيجة"],
    [
      {
        ...task,
        status: "under_inspection",
        inspection: "maintenance_inspection_returned_for_correction",
      },
      "صحح الفحص وأعد إرساله",
    ],
    [
      {
        ...task,
        status: "under_inspection",
        inspection: "maintenance_inspection_submitted_for_review",
      },
      "راجع الفحص",
    ],
    [
      {
        ...task,
        status: "under_inspection",
        inspection: "maintenance_inspection_approved",
      },
      "حدد مسار A",
    ],
    [{ ...task, status: "work_approved" }, "ابدأ الإصلاح"],
    [{ ...task, status: "in_progress" }, "وثّق إنجاز العمل"],
    [{ ...task, status: "ready_for_closure" }, "أغلق البلاغ الفرعي"],
    [{ ...task, status: "closed" }, "أغلق البلاغ الرئيسي"],
    [
      { ...task, status: "closed", parentStatus: "closed" },
      "أكد إنجاز البلاغ الفرعي",
    ],
    [
      { ...task, status: "requester_confirmed", parentStatus: "closed" },
      "أكد إنجاز البلاغ الرئيسي",
    ],
  ] as [Row, string][])(
    "routes according to stored facts %#",
    async (row, title) => {
      const s = await action(row);
      expect(s?.title).toBe(title);
      if (s?.role === "technician") {
        expect(technicianPageAllowed(s.path)).toBe(true);
        expect(s.userId).toBe(4);
      }
    }
  );
  it("never completes on a click or the wrong repair path", async () => {
    const confirmed = {
      ...task,
      status: "requester_confirmed",
      parentStatus: "requester_confirmed",
    };
    expect(await action({ ...confirmed, route: "C" })).toMatchObject({
      path: "/tickets/new",
    });
    expect(await action({ ...confirmed, route: "A" })).toBeUndefined();
  });
  it("uses IT claim, then assigned execution without maintenance triage", async () => {
    expect((await action({ id: 1, dept: 2 }, "IT"))?.role).toBe("it_member");
    expect(
      (await action({ ...task, claimedById: 4, status: "in_progress" }, "IT"))
        ?.userId
    ).toBe(4);
  });
  it("uses only linked purchase and physical returns", async () => {
    const state: Row = {
      need: 5,
      sourceId: 11,
      delivery: 7,
      lotId: 78,
      stage: "awaiting_review",
      usedQuantity: 2,
      issuedQuantity: 3,
    };
    const get = async (q: string, args?: any[]) => {
      if (q.includes("purchase_order_items")) {
        expect(args).toEqual([11, 7]);
        return { receivedAt: 1 };
      }
      return state;
    };
    const anchors: Row = {};
    expect((await materials(get, task, anchors))?.role).toBe("warehouse");
    expect(anchors.lot).toBe(78);
    state.returned = 11;
    expect((await materials(get, task, anchors))?.role).toBe(
      "maintenance_manager"
    );
  });
  it("routes pricing through both approvals and supply before receipt", () => {
    const p: Row = { po: 10, delegateId: 4, bundleId: 99, sentAt: 1 };
    expect(purchase(p).role).toBe("accountant");
    p.accountingApprovedById = 8;
    expect(purchase(p).role).toBe("senior_management");
    p.managementApprovedById = 9;
    expect(purchase(p).role).toBe("delegate_manager");
    p.purchasedAt = 1;
    p.itemStatus = "purchased";
    expect(purchase(p).path).toBe("/purchase-cycle");
    p.itemStatus = "delivered_to_warehouse";
    expect(purchase(p).path).toContain("poId=10");
  });
  it.each([
    ["waiting_warehouse_preparation", "warehouse"],
    ["waiting_delegate_receipt", "delegate_manager"],
    ["waiting_gate_exit", "gate_security"],
    ["waiting_gate_entry", "gate_security"],
    ["waiting_warehouse_receipt", "warehouse"],
    ["waiting_technician_handover", "warehouse"],
    ["delivered_for_reinstall", "technician"],
    ["reinstall_in_progress", "technician"],
  ])("external %s", (status, role) =>
    expect(externalJob({ status }, "/tickets/7")?.role).toBe(role)
  );
  it("requires an independent settlement and a successful report read", async () => {
    const draft = {
      status: "completed",
      draft: "applied",
      appliedSettlementId: 5,
      preparedById: 3,
      approvedById: 3,
    };
    expect((await countStock(async () => draft, {}))?.role).toBe("warehouse");
    draft.approvedById = 4;
    expect((await countStock(async () => draft, {}))?.focus).toBe("report");
    expect(
      await countStock(async () => draft, { report: true })
    ).toBeUndefined();
  });
});
