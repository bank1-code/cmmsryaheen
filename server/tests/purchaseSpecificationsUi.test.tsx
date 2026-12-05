import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ rejected: { rows: [] as any[], total: 0, page: 1, pageSize: 10 }, error: null as any, loading: false, queryCalls: [] as any[], compress: vi.fn() }));
vi.mock("../../client/src/hooks/useOfflineUpload", () => ({ compressImage: fixture.compress }));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: { purchaseSpecifications: {
  decide: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
  rejectedReturns: { useQuery: (input: any, options: any) => { fixture.queryCalls.push({ input, options }); return { data: fixture.rejected, isLoading: fixture.loading, error: fixture.error }; } },
} } }));
vi.mock("../../client/src/components/ui/dialog", () => ({
  useDialogComposition: () => ({ justEndedComposing: () => false, setComposing: () => {}, markCompositionEnd: () => {} }),
  Dialog: ({ open, children }: any) => open ? <div>{children}</div> : null,
  DialogContent: ({ children }: any) => <div>{children}</div>, DialogHeader: ({ children }: any) => <div>{children}</div>, DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a> }));

import { SpecificationReviewList, RejectedSpecificationReturns, SpecificationRejectionDialog, uploadSpecificationRejectionPhoto } from "../../client/src/components/purchase/PurchaseSpecifications";

const row = { id: 81, revision: 3, status: "pending", purchaseOrderId: 52, poNumber: "PR-TEST-52", purchaseOrderItemId: 33, itemName: "مادة الإنشاءات", quantity: 5, unit: "قطعة", receiptNumber: "REC-24", warehouseName: "الرئيسي", lotCode: "LOT-81", supplierName: "المورد", invoiceNumber: "INV-52", receivedAt: "2026-11-04", warehousePhotoUrl: "/api/media?key=goods-photo", purchasedPhotoUrl: "/api/media?key=purchase-photo", invoicePhotoUrl: "/api/media?key=invoice-photo", remainingReturnableQuantity: 4 };
const componentSource = readFileSync(new URL("../../client/src/components/purchase/PurchaseSpecifications.tsx", import.meta.url), "utf8");
const orderSource = readFileSync(new URL("../../client/src/pages/purchase/PurchaseOrders.tsx", import.meta.url), "utf8");
const returnSource = readFileSync(new URL("../../client/src/pages/inventory/WarehouseReturn.tsx", import.meta.url), "utf8");
function parse(source: string) { return ts.createSourceFile("fixture.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
function nodes<T extends ts.Node>(source: string, match: (node: ts.Node) => node is T): T[] {
  const found: T[] = []; const visit = (node: ts.Node) => { if (match(node)) found.push(node); ts.forEachChild(node, visit); }; visit(parse(source)); return found;
}
function evaluate(expression: string, scope: Record<string, any>) {
  const js = ts.transpileModule(`const result = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  return runInNewContext(`${js}\nresult;`, scope);
}
function initializer(source: string, name: string) {
  const declaration = nodes(source, ts.isVariableDeclaration).find(node => node.name.getText() === name);
  if (!declaration?.initializer) throw new Error(`Missing production initializer ${name}`);
  return declaration.initializer.getText();
}
function specificationEffect() {
  const call = nodes(returnSource, ts.isCallExpression).find(node => node.expression.getText() === "useEffect" && node.arguments[0]?.getText().includes("const source = specificationSource.data"));
  if (!call) throw new Error("Missing production specification prefill effect");
  return call.arguments[0].getText();
}
const tick = () => new Promise(resolve => setImmediate(resolve));

function photoHarness(enabled = true, upload: any = vi.fn(async (file: any) => ({ fileKey: `cmms/uploads/${file.name}`, fileUrl: `/${file.name}` }))) {
  const hook = nodes(componentSource, ts.isFunctionDeclaration).find(node => node.name?.text === "useSpecificationRejectionPhotos")!;
  let photos: any[] = [], cleanup = () => {}, nextId = 0;
  const updates = vi.fn((value: any[]) => { photos = value; });
  const urls = { createObjectURL: vi.fn(() => `blob:photo-${++nextId}`), revokeObjectURL: vi.fn() };
  const errors = vi.fn();
  const fn = evaluate(hook.getText().replace(/^export /, ""), {
    useState: (value: any) => [value, updates], useRef: (value: any) => ({ current: value }),
    useEffect: (effect: () => () => void) => { cleanup = effect(); }, URL: urls, AbortController, Error,
    crypto: { randomUUID: () => `draft-${++nextId}` }, MAX_REJECTION_PHOTOS: 4,
    toast: { error: errors }, uploadSpecificationRejectionPhoto: upload,
  });
  return { controller: fn(enabled), photos: () => photos, cleanup: () => cleanup(), upload, urls, errors, updates };
}
const imageFile = (name = "photo.jpg") => ({ name, type: "image/jpeg", size: 1024 }) as File;

beforeEach(() => { fixture.rejected = { rows: [], total: 0, page: 1, pageSize: 10 }; fixture.error = null; fixture.loading = false; fixture.queryCalls = []; fixture.compress.mockReset(); fixture.compress.mockImplementation(async file => file); });
afterEach(() => vi.unstubAllGlobals());

describe("rejected specification presentation inside Returns Center", () => {
  it("keeps rejected facts, photos and paging visible in read-only mode without a return action", () => {
    fixture.rejected = { rows: [{ ...row, notes: "سبب الرفض", rejectionPhotos: [{ id: 91, fileKey: "cmms/uploads/rejected.jpg", fileUrl: "/api/media?key=rejected-photo" }] }], total: 24, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns centerMode readOnly />);
    for (const value of [row.itemName, row.poNumber, row.lotCode, "سبب الرفض", "صور توضح سبب الرفض", "تكبير صورة الرفض 1", "التالي"]) expect(html).toContain(value);
    expect(html).toContain("rejected-photo");
    expect(html).not.toContain("بدء الإرجاع للمورد");
    expect(html).not.toContain("/warehouse/return?");
    expect(fixture.queryCalls[0].input).toEqual({ page: 1, pageSize: 10 });
  });
  it("filters only the loaded page in either language while retaining the exact source links and server paging", () => {
    fixture.rejected = { rows: [row, { ...row, id: 82, itemName: "PIPE", poNumber: "PR-OTHER", supplierName: "Different" }], total: 24, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns centerMode search="إنش" />);
    expect(html).toContain(row.itemName); expect(html).not.toContain("PIPE");
    expect(html).toContain('href="/warehouse/return?specificationId=81&amp;returnTo=returns-center&amp;returnTab=specifications"');
    const english = renderToStaticMarkup(<RejectedSpecificationReturns centerMode search="pIpe" />);
    expect(english).toContain("PIPE"); expect(english).not.toContain(row.itemName);
    expect(fixture.queryCalls.map(call => call.input)).toEqual([{ page: 1, pageSize: 10 }, { page: 1, pageSize: 10 }]);
  });
  it("does not mistake a current-page filter miss for absence of all rejected material", () => {
    fixture.rejected = { rows: [row], total: 24, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns centerMode search="unmatched" />);
    expect(html).toContain("البحث في الصفحة الحالية فقط");
    expect(html).toContain("إجمالي المرفوضات: 24");
    expect(html).toContain("لا توجد نتائج مطابقة في الصفحة الحالية");
    expect(html).not.toContain("لا توجد كميات مرفوضة تنتظر الإرجاع");
    expect(html).toContain("التالي");
  });
  it("keeps the original screen presentation and query defaults intact", () => {
    fixture.rejected = { rows: [row], total: 1, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns search="unmatched" />);
    expect(html).toContain(row.itemName); expect(html).not.toContain("البحث في الصفحة الحالية فقط");
    expect(fixture.queryCalls[0].input).toEqual({ page: 1, pageSize: 10 });
  });
});

describe("specification review UI", () => {
  it("shows received item context, scoped item media, explicit decisions and bounded pagination", () => {
    const html = renderToStaticMarkup(<SpecificationReviewList data={{ rows: [row], total: 21, page: 1, pageSize: 10 }} isLoading={false} page={1} onPageChange={() => {}} onDecisionSaved={() => {}} />);
    for (const value of [row.itemName, row.poNumber, row.receiptNumber, row.invoiceNumber, row.supplierName, row.lotCode, "مطابق — موافقة", "غير مطابق — رفض", "ملاحظات المطابقة (اختياري)", "التالي", "1 / 3"]) expect(html).toContain(value);
    expect(html).toContain('href="/purchase-orders/52"');
    for (const key of ["goods-photo", "purchase-photo", "invoice-photo"]) expect(html).toContain(key);
    expect(html).not.toContain("receiptId=");
  });
  it("defaults the rejected quantity to all received stock and explains automatic approval of the remainder", () => {
    const html = renderToStaticMarkup(<SpecificationReviewList data={{ rows: [{ ...row, quantity: 20 }], total: 1, page: 1, pageSize: 10 }} isLoading={false} page={1} onPageChange={() => {}} onDecisionSaved={() => {}} />);
    expect(html).toContain("الكمية المراد رفضها"); expect(html).toContain('value="20"');
    expect(html).toContain('max="20"'); expect(html).toContain('step="0.001"');
    expect(html).toContain("زر «مطابق — موافقة» يعتمد كامل الكمية المستلمة");
  });
  it("shows only the rejected portion as returnable while preserving the full received quantity", () => {
    fixture.rejected = { rows: [{ ...row, status: "partial", quantity: 20, rejectedQuantity: 9, rejectedRemainingQuantity: 9, remainingReturnableQuantity: 9 }], total: 1, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns />);
    expect(html).toContain("الكمية المرفوضة"); expect(html).toContain("9 قطعة");
    expect(html).toContain("20 قطعة"); expect(html).toContain("المتبقي القابل للإرجاع: 9 قطعة");
  });
  it("reports load failures and empty scope explicitly", () => {
    const props = { isLoading: false, page: 1, onPageChange: () => {}, onDecisionSaved: () => {} };
    expect(renderToStaticMarkup(<SpecificationReviewList {...props} error={{ message: "تعذر تحميل المطابقة" }} />)).toContain('role="alert"');
    expect(renderToStaticMarkup(<SpecificationReviewList {...props} />)).toContain("لا توجد أصناف بانتظار مطابقة المواصفات");
  });
  it("renders senior oversight without decisions or notes and does not link a forbidden order", () => {
    const html = renderToStaticMarkup(<SpecificationReviewList data={{ rows: [{ ...row, canOpenOrder: false }], total: 1, page: 1, pageSize: 10 }} isLoading={false} page={1} onPageChange={() => {}} onDecisionSaved={() => {}} canDecide={false} />);
    expect(html).toContain(row.itemName); expect(html).toContain(row.poNumber);
    expect(html).toContain("goods-photo"); expect(html).not.toContain('href="/purchase-orders/52"');
    expect(html).not.toContain("مطابق — موافقة"); expect(html).not.toContain("غير مطابق — رفض"); expect(html).not.toContain("ملاحظات المطابقة (اختياري)");
  });
  it("keeps approval unchanged and opens the rejection dialog before sending a separate confirmed rejection", async () => {
    const callbacks = nodes(componentSource, ts.isJsxAttribute).filter(node => node.name.getText() === "onClick" && node.initializer?.getText().includes("decide.mutate"));
    expect(callbacks).toHaveLength(1);
    const mutate = vi.fn();
    for (const callback of callbacks) {
      const expression = (callback.initializer as ts.JsxExpression).expression!.getText();
      evaluate(expression, { decide: { mutate }, row, notes: { [row.id]: "  غير مطابق  " }, rejectedQuantity: 2 })();
    }
    expect(mutate.mock.calls.map(([input]) => ({ ...input }))).toEqual([{ id: 81, revision: 3, decision: "approved", notes: "غير مطابق" }]);
    expect(mutate.mock.calls[0][0]).not.toHaveProperty("rejectionPhotoKeys");
    const open = nodes(componentSource, ts.isJsxAttribute).find(node => node.name.getText() === "onClick" && node.initializer?.getText().includes("setRejection({ row"))!;
    const setRejection = vi.fn();
    evaluate((open.initializer as ts.JsxExpression).expression!.getText(), { setRejection, row, rejectedQuantity: 2, notes: { [row.id]: "سبب الرفض" } })();
    expect(setRejection).toHaveBeenCalledWith({ row, quantity: 2, notes: "سبب الرفض" });
    expect(mutate).toHaveBeenCalledTimes(1);
    const confirmed = nodes(componentSource, ts.isJsxAttribute).find(node => node.name.getText() === "onConfirm" && node.initializer?.getText().includes("decide.mutateAsync"))!;
    const mutateAsync = vi.fn(async () => ({}));
    await evaluate((confirmed.initializer as ts.JsxExpression).expression!.getText(), { decide: { mutateAsync }, rejection: { row, quantity: 2 } })("سبب الرفض", ["cmms/uploads/rejected.jpg"]);
    expect(mutateAsync).toHaveBeenCalledWith({ id: 81, revision: 3, decision: "rejected", rejectedQuantity: 2, notes: "سبب الرفض", rejectionPhotoKeys: ["cmms/uploads/rejected.jpg"] });
  });
  it.each(["construction_procurement_manager", "admin", "owner", "warehouse", "accounting", "senior_management", "technician", "maintenance_manager"])("preserves exact tab grant for %s", role => {
    expect(evaluate(initializer(orderSource, "canReviewSpecifications"), { user: { role } })).toBe(["construction_procurement_manager", "admin", "owner"].includes(role));
  });
  it.each(["construction_procurement_manager", "admin", "owner", "warehouse", "senior_management", "technician"])("grants tab visibility independently from decisions for %s", role => {
    const canReviewSpecifications = ["construction_procurement_manager", "admin", "owner"].includes(role);
    expect(evaluate(initializer(orderSource, "canViewSpecifications"), { canReviewSpecifications, user: { role } })).toBe(canReviewSpecifications || role === "senior_management");
  });
  it("uses one pending-list query for tab badge and contents", () => {
    expect(orderSource.match(/trpc\.purchaseSpecifications\.list\.useQuery/g)).toHaveLength(1);
    const query = nodes(orderSource, ts.isCallExpression).find(node => node.expression.getText() === "trpc.purchaseSpecifications.list.useQuery")!;
    const options = evaluate(query.arguments[1].getText(), { canViewSpecifications: false, independentReadOptions: {} });
    expect(options.enabled).toBe(false);
  });
  it("returns to the final existing page after approving the last row of a page", () => {
    const effect = nodes(orderSource, ts.isCallExpression).find(node => node.expression.getText() === "useEffect" && node.arguments[0]?.getText().includes("specificationPage > lastPage"))!;
    const setSpecificationPage = vi.fn();
    evaluate(effect.arguments[0].getText(), { specifications: { data: { total: 10 } }, PAGE_SIZE: 10, specificationPage: 2, setSpecificationPage, Math })();
    expect(setSpecificationPage).toHaveBeenCalledWith(1);
  });
});

describe("rejected stock handoff to native supplier returns", () => {
  it("shows saved rejection photos under the reason with exact preview URLs and no removal controls", () => {
    fixture.rejected = { rows: [{ ...row, status: "partial", notes: "سبب الرفض", rejectionPhotos: [{ id: 1, fileKey: "cmms/uploads/rejection-1.jpg", fileUrl: "/api/media?key=cmms%2Fuploads%2Frejection-1.jpg" }] }], total: 1, page: 1, pageSize: 10 };
    const html = renderToStaticMarkup(<RejectedSpecificationReturns />);
    expect(html.indexOf("سبب الرفض")).toBeLessThan(html.indexOf("صور توضح سبب الرفض"));
    expect(html).toContain('aria-label="تكبير صورة الرفض 1 — PR-TEST-52"');
    expect(html).toContain('src="/api/media?key=cmms%2Fuploads%2Frejection-1.jpg"');
    expect(html).not.toContain("حذف صورة الرفض");
  });
  it("shows remaining rejected quantity and a verified-source link without creating a return", () => {
    fixture.rejected.rows = [{ ...row, status: "rejected", notes: "المقاس لا يطابق" }]; fixture.rejected.total = 1;
    const html = renderToStaticMarkup(<RejectedSpecificationReturns />);
    expect(html).toContain('href="/warehouse/return?specificationId=81"');
    expect(html).toContain("المقاس لا يطابق"); expect(html).toContain("المتبقي القابل للإرجاع: 4 قطعة");
    expect(fixture.queryCalls).toHaveLength(1); expect(fixture.queryCalls[0].input).toEqual({ page: 1, pageSize: 10 });
  });
  it("prefills only the server-verified lot, caps native availability, and never submits automatically", async () => {
    const states: Record<string, any> = {}; const resolve = vi.fn(async (_input: any) => ({ availableQuantity: 3, item: { id: 90 }, trackingToken: "verified" }));
    const scope: any = { specificationSource: { data: { ...row, warehouseId: 7, trackingToken: "verified", notes: "  رفض المواصفات  " } }, lotsEnabled: true, specificationRequested: true, specificationLot: { mutateAsync: resolve }, Number, Math, Error };
    for (const state of ["SpecificationReady", "SpecificationError", "ReturnMode", "ReturnWarehouseId", "ReturnLotInfo", "SelectedItem", "SelectedSource", "SelectedVendorKey", "ReturnedQuantity", "Reason", "Step"]) scope[`set${state}`] = (value: any) => { states[state] = value; };
    const cleanup = evaluate(specificationEffect(), scope)(); await tick();
    expect(resolve.mock.calls[0][0]).toEqual({ warehouseId: 7, trackingToken: "verified" });
    expect(states).toMatchObject({ ReturnMode: "supplier", ReturnWarehouseId: "7", ReturnedQuantity: 3, Reason: "رفض المواصفات", Step: "confirm", SpecificationReady: true });
    expect(states.SelectedItem).toEqual({ id: 90 }); cleanup();
  });
  it("ignores an obsolete native resolution after source navigation", async () => {
    let finish!: (data: any) => void; const apply = vi.fn();
    const scope: any = { specificationSource: { data: { ...row, warehouseId: 7, trackingToken: "verified" } }, lotsEnabled: true, specificationRequested: true, specificationLot: { mutateAsync: () => new Promise(resolve => { finish = resolve; }) }, Number, Math, Error };
    for (const state of ["SpecificationReady", "SpecificationError", "ReturnMode", "ReturnWarehouseId", "ReturnLotInfo", "SelectedItem", "SelectedSource", "SelectedVendorKey", "ReturnedQuantity", "Reason", "Step"]) scope[`set${state}`] = apply;
    const cleanup = evaluate(specificationEffect(), scope)(); apply.mockClear(); cleanup(); finish({ availableQuantity: 2, item: { id: 90 } }); await tick();
    expect(apply).not.toHaveBeenCalled();
  });
  it("requires source verification before native confirmation while ordinary returns remain unchanged", () => {
    const expression = initializer(returnSource, "specificationBlocked");
    const base = { specificationRequested: true, validSpecificationId: true, specificationReady: true, specificationId: 81, specificationSource: { data: { id: 81, trackingToken: "verified", warehouseId: 7 }, error: null }, returnLotInfo: { trackingToken: "verified" }, returnWarehouseId: "7", specificationError: "" };
    expect(evaluate(expression, base)).toBe(false);
    expect(evaluate(expression, { ...base, specificationReady: false })).toBe(true);
    expect(evaluate(expression, { ...base, validSpecificationId: false })).toBe(true);
    expect(evaluate(expression, { ...base, specificationSource: { error: new Error("forbidden") } })).toBe(true);
    expect(evaluate(expression, { ...base, specificationId: 82 })).toBe(true);
    expect(evaluate(expression, { ...base, returnLotInfo: { trackingToken: "other-lot" } })).toBe(true);
    expect(evaluate(expression, { ...base, returnWarehouseId: "8" })).toBe(true);
    expect(evaluate(expression, { ...base, specificationRequested: false, specificationReady: false })).toBe(false);
  });
});

describe("optional rejection image dialog", () => {
  it("keeps the chosen quantity read-only and offers separate camera/gallery inputs sharing a four-photo budget", () => {
    const html = renderToStaticMarkup(<SpecificationRejectionDialog row={{ ...row, quantity: 20 }} rejectedQuantity={9} initialNotes="سبب الرفض" saving={false} canDecide onClose={() => {}} onConfirm={async () => {}} />);
    expect(html).toContain('id="specification-confirm-rejected-quantity"');
    expect(html).toContain('readOnly=""'); expect(html).toContain('value="9"');
    expect(html).toContain('capture="environment"'); expect(html).toContain('multiple=""');
    expect(html).toContain("اختيار صور الرفض من الجهاز"); expect(html).toContain("التقاط صورة للرفض");
    expect(html).toContain("تأكيد الرفض"); expect(html).toContain("0 / 4");
  });
  it("does not expose uploads or rejection controls to a view-only actor", () => {
    const html = renderToStaticMarkup(<SpecificationRejectionDialog row={row} rejectedQuantity={2} initialNotes="" saving={false} canDecide={false} onClose={() => {}} onConfirm={async () => {}} />);
    expect(html).not.toContain('type="file"'); expect(html).not.toContain("تأكيد الرفض");
    const h = photoHarness(false); h.controller.addPhotos([imageFile()]);
    expect(h.upload).not.toHaveBeenCalled(); expect(h.urls.createObjectURL).not.toHaveBeenCalled();
    expect(h.controller.photoKeys()).toBeNull(); h.cleanup();
  });
  it("reserves four slots synchronously across overlapping camera and gallery selections", async () => {
    const h = photoHarness();
    h.controller.addPhotos([imageFile("1.jpg"), imageFile("2.jpg"), imageFile("3.jpg")]);
    h.controller.addPhotos([imageFile("4.jpg"), imageFile("5.jpg")]);
    expect(h.photos()).toHaveLength(4); expect(h.upload).toHaveBeenCalledTimes(4);
    expect(h.controller.photoKeys()).toBeNull();
    await tick();
    expect(h.controller.photoKeys()).toEqual(["cmms/uploads/1.jpg", "cmms/uploads/2.jpg", "cmms/uploads/3.jpg", "cmms/uploads/4.jpg"]);
    expect(h.errors).toHaveBeenCalledWith("يمكن إرفاق أربع صور فقط للرفض"); h.cleanup();
  });
  it("rejects non-image and oversized inputs while accepting Android octet-stream image files", async () => {
    const h = photoHarness();
    h.controller.addPhotos([
      { name: "document.pdf", type: "application/pdf", size: 1000 },
      { name: "camera.jpg", type: "application/octet-stream", size: 1000 },
      { name: "too-large.jpg", type: "image/jpeg", size: 16 * 1024 * 1024 + 1 },
      { name: "empty.png", type: "image/png", size: 0 },
    ] as File[]);
    await tick();
    expect(h.photos()).toHaveLength(1); expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.photos()[0].file.name).toBe("camera.jpg"); expect(h.errors).toHaveBeenCalledTimes(3); h.cleanup();
  });
  it("checks final reason, upload completion, read-only state and duplicate clicks before confirmation", async () => {
    const expression = initializer(componentSource, "confirm"), onConfirm = vi.fn(async () => ({}));
    const base = { images: { photoKeys: () => [] }, canDecide: true, busy: false, submitLock: { current: false },
      partial: true, reason: "  سبب الرفض  ", setSubmitting: vi.fn(), onConfirm };
    for (const changes of [{ reason: " " }, { canDecide: false }, { busy: true }, { submitLock: { current: true } }, { images: { photoKeys: () => null } }]) {
      await evaluate(expression, { ...base, ...changes })();
    }
    expect(onConfirm).not.toHaveBeenCalled();
    await evaluate(expression, base)(); expect(onConfirm).toHaveBeenCalledWith("سبب الرفض", []);
  });
  it("keeps the rejection draft open while its nested image preview is active", () => {
    const callback = nodes(componentSource, ts.isJsxAttribute).find(node => node.name.getText() === "onOpenChange" && node.initializer?.getText().includes("!busy && !preview"))!;
    const onClose = vi.fn();
    evaluate((callback.initializer as ts.JsxExpression).expression!.getText(), { busy: false, preview: { url: "blob:local-photo" }, onClose })(false);
    expect(onClose).not.toHaveBeenCalled();
    evaluate((callback.initializer as ts.JsxExpression).expression!.getText(), { busy: false, preview: null, onClose })(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("blocks confirmation after an upload failure until retry succeeds or the failed image is removed", async () => {
    const upload = vi.fn().mockRejectedValueOnce(Error("تعذر الرفع")).mockResolvedValueOnce({ fileKey: "cmms/uploads/retried.jpg", fileUrl: "/retried.jpg" });
    const h = photoHarness(true, upload);
    h.controller.addPhotos([imageFile()]); await tick();
    expect(h.photos()[0]).toMatchObject({ status: "error", error: "تعذر الرفع" });
    expect(h.controller.photoKeys()).toBeNull();
    h.controller.retryPhoto(h.photos()[0].id); await tick();
    expect(h.controller.photoKeys()).toEqual(["cmms/uploads/retried.jpg"]);
    h.controller.removePhoto(h.photos()[0].id);
    expect(h.controller.photoKeys()).toEqual([]); expect(h.urls.revokeObjectURL).toHaveBeenCalledTimes(1); h.cleanup();
  });
  it("aborts closing uploads, releases object URLs and ignores callbacks that finish after close", async () => {
    let finish!: (value: any) => void;
    const upload = vi.fn((_file: any, _signal: AbortSignal) => new Promise(resolve => { finish = resolve; }));
    const h = photoHarness(true, upload); h.controller.addPhotos([imageFile()]);
    const updateCount = h.updates.mock.calls.length;
    h.cleanup();
    expect(upload.mock.calls[0][1].aborted).toBe(true);
    expect(h.urls.revokeObjectURL).toHaveBeenCalledTimes(1);
    finish({ fileKey: "cmms/uploads/late.jpg", fileUrl: "/late.jpg" }); await tick();
    expect(h.updates).toHaveBeenCalledTimes(updateCount);
    h.controller.addPhotos([imageFile("after-close.jpg")]); expect(upload).toHaveBeenCalledTimes(1);
  });
  it("compresses and uploads through the existing endpoint with credentials, submitting clean keys separately", async () => {
    const compressed = new Blob(["small"], { type: "image/jpeg" }); fixture.compress.mockResolvedValue(compressed);
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => ({ ok: true, json: async () => ({ fileKey: "cmms/uploads/photo.jpg", url: "/api/media?key=photo.jpg" }) }));
    vi.stubGlobal("fetch", fetcher);
    expect(await uploadSpecificationRejectionPhoto(imageFile(), new AbortController().signal)).toEqual({ fileKey: "cmms/uploads/photo.jpg", fileUrl: "/api/media?key=photo.jpg" });
    expect(fetcher.mock.calls[0][0]).toBe("/api/upload");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", credentials: "include" });
    expect((fetcher.mock.calls[0][1] as any).body.get("file").type).toBe("image/jpeg");
  });
  it("rejects oversized compressed photos and unconfirmed upload responses without saving a decision", async () => {
    fixture.compress.mockResolvedValue(new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: "image/jpeg" }));
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(uploadSpecificationRejectionPhoto(imageFile(), new AbortController().signal)).rejects.toThrow("10 ميجابايت");
    expect(fetcher).not.toHaveBeenCalled();
    fixture.compress.mockResolvedValue(new Blob(["small"], { type: "image/jpeg" }));
    fetcher.mockResolvedValue({ ok: true, json: async () => ({ url: "/missing-key.jpg" }) });
    await expect(uploadSpecificationRejectionPhoto(imageFile(), new AbortController().signal)).rejects.toThrow("تعذر تأكيد رفع الصورة");
  });
});
