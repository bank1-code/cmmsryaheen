import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";
import { mediaUrl } from "../../client/src/lib/mediaUrl";
import type { SeniorLinkedPurchaseOrder as Order } from "../../shared/senior-linked-purchase";

// Load only declarations into the VM; app DB/environment and trpc modules are never imported.
function declaration(path: string, name: string, kind = ts.ScriptKind.TSX) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    kind
  );
  const node = source.statements.find(
    node => ts.isFunctionDeclaration(node) && node.name?.text === name
  );
  if (!node) throw Error(`Missing production declaration: ${name}`);
  return ts.transpileModule(
    `(${node.getText(source).replace(/^export (?:default )?/, "")})`,
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    }
  ).outputText;
}
const translations = { ar, en, ur };
const state = {
  language: "ar" as keyof typeof translations,
  search: "",
  data: undefined as Order | undefined,
  loading: false,
  error: null as unknown,
  calls: [] as any[],
  effects: [] as (() => void)[],
  buttons: [] as any[],
  refetch: vi.fn(),
};
const language = () => ({
  language: state.language,
  dir: state.language === "en" ? "ltr" : "rtl",
  t: translations[state.language],
});
const hookFile = "client/src/hooks/useContentTranslation.ts";
const getLocalizedItemField = vm.runInNewContext(
  declaration(hookFile, "getLocalizedItemField", ts.ScriptKind.TS)
);
const useStaticLabels = vm.runInNewContext(
  declaration(hookFile, "useStaticLabels", ts.ScriptKind.TS),
  { useLanguage: language }
);
const box =
  (tag: string) =>
  ({ children, variant: _variant, ...props }: any) =>
    React.createElement(tag, props, children);
const rejectUnexpected = (target: object) =>
  new Proxy(target, {
    get(object, key) {
      if (!(key in object))
        throw Error(`Unexpected read/write endpoint or hook: ${String(key)}`);
      return Reflect.get(object, key);
    },
  });
const trpc = rejectUnexpected({
  purchaseOrders: rejectUnexpected({
    linkedReadOnly: rejectUnexpected({
      useQuery: (input: any, options: any) => {
        state.calls.push({ input, options });
        return {
          data: state.data,
          isLoading: state.loading,
          error: state.error,
          refetch: state.refetch,
        };
      },
    }),
  }),
});
const context = {
  React,
  trpc,
  useTranslation: language,
  // Existing entry-source tests retain their original purchase-list return behavior.
  useYourWorkReturn: () => ({ isFromYourWork: false, backToYourWork: () => false, backLabel: "", returnHref: "/your-work" }),
  useStaticLabels,
  getLocalizedItemField,
  mediaUrl,
  useSearch: () => state.search,
  useEffect: (effect: () => void) => {
    state.effects.push(effect);
  },
  independentReadOptions: { trpc: { context: { independentRead: true } } },
  Link: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  Badge: box("span"),
  Card: box("article"),
  CardHeader: box("header"),
  CardTitle: box("h3"),
  CardContent: box("div"),
  Button: (props: any) => {
    state.buttons.push(props);
    return <button {...props} />;
  },
  document: { getElementById: vi.fn(() => ({ scrollIntoView: vi.fn() })) },
  URLSearchParams,
};
const Page = vm.runInNewContext(
  declaration(
    "client/src/components/purchase/SeniorLinkedPurchaseOrder.tsx",
    "SeniorLinkedPurchaseOrder"
  ),
  context
);
const render = () => renderToStaticMarkup(<Page orderId={300566} />);
const fixture = (): Order => ({
  id: 300566,
  poNumber: "PR-2026-300566",
  status: "pending_accounting",
  createdAt: "2026-11-30T07:00:00Z",
  submittedAt: "2026-11-30T08:00:00Z",
  requestedByName: "Request creator",
  readOnly: true,
  items: [
    {
      id: 81,
      purchaseOrderId: 300566,
      itemName: "Original item",
      itemName_ar: "صنف عربي",
      itemName_en: "English item",
      itemName_ur: "اردو آئٹم",
      description: "Original description",
      description_ar: "مواصفات عربية",
      description_en: "English specifications",
      description_ur: "اردو تفصیلات",
      notes: "Authorized item note",
      quantity: 4,
      unit: "قطعة",
      status: "estimated",
      requiredDate: "2026-12-05",
      estimatedUnitCost: "12.50",
      estimatedTotalCost: "50",
      actualUnitCost: "13",
      actualTotalCost: "52",
      supplierName: "Allowed supplier",
      supplierInvoiceNumber: "INV-19",
      delegateName: "Allowed delegate",
      siteName: "Allowed site",
      sectionName: "Allowed section",
      assetName: "Allowed asset",
      photoUrl: "cmms/uploads/original.webp",
      invoicePhotoUrl: "uploads/invoice.webp",
      purchasedPhotoUrl: "/api/media?key=purchased.webp",
      warehousePhotoUrl: "warehouse.webp",
    },
  ],
});
beforeEach(() => {
  state.language = "ar";
  state.search = "";
  state.data = fixture();
  state.loading = false;
  state.error = null;
  state.calls = [];
  state.effects = [];
  state.buttons = [];
  state.refetch.mockReset();
  context.document.getElementById.mockClear();
});

describe("senior linked purchase read-only facts", () => {
  it.each(["ar", "en", "ur"] as const)(
    "renders localized labels, item fields and direction in %s",
    lang => {
      state.language = lang;
      const html = render(),
        t = translations[lang];
      expect(html).toContain(`dir="${lang === "en" ? "ltr" : "rtl"}"`);
      for (const value of [
        t.purchaseOrders.title,
        t.purchaseOrders.requestedBy,
        t.purchaseOrders.specifications,
        t.purchaseOrders.estimatedUnitCost,
        state.data!.items[0][`itemName_${lang}`]!,
        state.data!.items[0][`description_${lang}`]!,
        t.poStatus.pending_accounting,
        t.poItemStatus.estimated,
      ])
        expect(html).toContain(value);
      expect(html).toContain(
        { ar: "استعراض فقط", en: "View only", ur: "صرف مشاہدہ" }[lang]
      );
      if (lang !== "ar") expect(html).not.toContain("صنف عربي");
    }
  );
  it("loads only the explicit order through the independent read query, with no mutation or directory calls", () => {
    render();
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toEqual({
      input: { id: 300566 },
      options: { retry: false, trpc: { context: { independentRead: true } } },
    });
  });
  it("shows authorized facts without editable fields, approval, financial header summaries or PDF actions", () => {
    Object.assign(state.data!, {
      notes: "SECRET HEADER NOTE",
      totalEstimatedCost: "SECRET TOTAL",
      pdfAllowed: true,
      accountingNotes: "SECRET ACCOUNTING NOTE",
    });
    const html = render();
    for (const value of [
      "PR-2026-300566",
      "Request creator",
      "Allowed supplier",
      "INV-19",
      "Allowed delegate",
      "Allowed site",
      "Allowed section",
      "Allowed asset",
      "Authorized item note",
      "قطعة",
    ])
      expect(html).toContain(value);
    for (const value of [
      "SECRET HEADER NOTE",
      "SECRET TOTAL",
      "SECRET ACCOUNTING NOTE",
      "PDF",
      "<input",
      "<textarea",
      "<select",
      ar.purchaseOrders.approveAccounting,
      ar.purchaseOrders.approveManagement,
      ar.common.download,
      ar.common.print,
    ])
      expect(html).not.toContain(value);
    expect(state.buttons).toHaveLength(0);
  });
  it("uses the media proxy for all four stored item images and gives each a localized caption", () => {
    const html = render();
    for (const image of [
      "/api/media?key=cmms%2Fuploads%2Foriginal.webp",
      "/api/media?key=uploads%2Finvoice.webp",
      "/api/media?key=purchased.webp",
      "/api/media?key=cmms%2Fuploads%2Fwarehouse.webp",
    ])
      expect(html).toContain(image);
    for (const label of [
      ar.purchaseOrders.itemPhoto,
      ar.purchaseOrders.invoicePhoto,
      ar.purchaseOrders.purchasedItemPhoto,
      ar.purchaseOrders.warehousePhoto,
    ])
      expect(html).toContain(label);
    expect(html.match(/<img /g) || []).toHaveLength(4);
  });
  it("shows a nonempty loading state", () => {
    state.loading = true;
    state.data = undefined;
    const html = render();
    expect(html).toContain('role="status"');
    expect(html).toContain(ar.common.loading);
    expect(html).not.toContain("PR-2026");
  });
  it.each(["ar", "en", "ur"] as const)(
    "shows a localized failure, suppresses stale facts and permits only retry in %s",
    lang => {
      state.language = lang;
      state.error = { message: "SQL secret details" };
      const html = render();
      expect(html).toContain('role="alert"');
      expect(html).not.toContain("SQL secret");
      expect(html).not.toContain("PR-2026-300566");
      expect(state.buttons).toHaveLength(1);
      expect(String(state.buttons[0].children).trim().length).toBeGreaterThan(
        0
      );
      state.buttons[0].onClick();
      expect(state.refetch).toHaveBeenCalledOnce();
    }
  );
  it("shows an explicit empty result and safely renders a scope with no items", () => {
    state.data = undefined;
    expect(render()).toContain(ar.common.noData);
    state.data = { ...fixture(), items: [] };
    const html = render();
    expect(html).toContain("PR-2026-300566");
    expect(html).toContain(ar.common.noData);
    expect(html).not.toContain("صنف عربي");
  });
  it("focuses only an item already present in the authorized projection, without fetching siblings", () => {
    state.search = "?itemId=81";
    expect(render()).toContain('data-focused="true"');
    state.effects[0]();
    expect(context.document.getElementById).toHaveBeenCalledWith(
      "senior-linked-purchase-item-81"
    );
    expect(state.calls).toHaveLength(1);
    state.effects = [];
    state.search = "?itemId=999";
    context.document.getElementById.mockClear();
    expect(render()).not.toContain('data-focused="true"');
    state.effects[0]();
    expect(context.document.getElementById).not.toHaveBeenCalled();
  });
  it("falls back to original item text when a requested stored translation is missing", () => {
    state.language = "en";
    state.data!.items[0].itemName_en = null;
    state.data!.items[0].description_en = null;
    const html = render();
    expect(html).toContain("Original item");
    expect(html).toContain("Original description");
    expect(html).not.toContain("صنف عربي");
  });
});
