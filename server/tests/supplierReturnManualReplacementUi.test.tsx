import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: false, loading: false, role: "operator", replacements: {} as Record<number, any>, objectState: 0, buttons: [] as any[], mutations: [] as any[], pickerRenders: 0 }));
vi.mock("react", async load => {
  const real = await load<typeof import("react")>();
  return { ...real, useState: (initial: any) => {
    if (initial && Object.getPrototypeOf(initial) === Object.prototype && !Object.keys(initial).length && ++state.objectState === 4)
      return [state.replacements, (next: any) => { state.replacements = typeof next === "function" ? next(state.replacements) : next; }];
    return real.useState(initial);
  } };
});
vi.mock("../../client/src/hooks/useCatalogMode", () => ({ useCatalogMode: () => ({ catalogEnabled: state.enabled, isLoading: state.loading, error: null }) }));
vi.mock("../../client/src/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 12, role: state.role, isActive: 1 } }) }));
vi.mock("../../client/src/components/catalog/CatalogPickerDialog", () => ({ CatalogPickerDialog: () => { state.pickerRenders++; return <div>CATALOG-PICKER</div>; } }));
vi.mock("../../client/src/components/ui/button", () => ({ Button: (props: any) => { state.buttons.push(props); return <button disabled={props.disabled}>{props.children}</button>; } }));
vi.mock("../../client/src/lib/trpc", () => {
  const mutation = () => ({ mutate: (input: any) => state.mutations.push(input), isPending: false });
  return { trpc: { supplierReturns: {
    status: { useQuery: () => ({ data: { enabled: true } }) },
    list: { useQuery: () => ({ data: { total: 1, items: [{ id: 1, revision: 3, creatorId: 12, delegateId: 10, itemName: "الأصل", returnNumber: "RTN-1", returnedQuantity: 1, returnedUnit: "قطعة", handoverStatus: "accepted", resolution: "change_item", creatorDecision: "pending" }] }, refetch: vi.fn() }) },
    command: { useMutation: mutation }, chooseReplacement: { useMutation: mutation }, confirmRefund: { useMutation: mutation }, cancelAfterRefund: { useMutation: mutation },
  } } };
});
import { SupplierReturns } from "../../client/src/components/purchase/SupplierReturns";

beforeEach(() => {
  state.enabled = false; state.loading = false; state.role = "operator"; state.objectState = 0; state.buttons = []; state.mutations = []; state.pickerRenders = 0;
  state.replacements = { 1: { id: null, name: "مصباح LED طراز X", unit: "علبة", quantity: 2, image: "" } };
});

it("renders bounded manual material and unit fields without any catalog picker while hidden", () => {
  const html = renderToStaticMarkup(<SupplierReturns />);
  expect(html).toContain('aria-label="اسم ووصف المادة البديلة"');
  expect(html).toContain('aria-label="وحدة المادة البديلة"');
  expect(html).toContain('maxLength="300"'); expect(html).toContain('maxLength="50"');
  expect(html).not.toContain("اختيار من الكتالوج"); expect(state.pickerRenders).toBe(0);
  state.buttons.find(button => button.children === "حفظ اختيار البديل").onClick();
  expect(state.mutations[0]).toMatchObject({ caseId: 1, expectedRevision: 3, catalogItemId: null, itemName: "مصباح LED طراز X", unit: "علبة", quantity: 2 });
});

it("retains the same operation key for an uncertain retry of the manual material selection", () => {
  renderToStaticMarkup(<SupplierReturns />);
  const button = state.buttons.find(button => button.children === "حفظ اختيار البديل");
  button.onClick(); button.onClick();
  expect(state.mutations).toHaveLength(2);
  expect(state.mutations[0]).toEqual(state.mutations[1]);
});

it("keeps enabled catalog selection and senior oversight permissions unchanged", () => {
  state.enabled = true;
  let html = renderToStaticMarkup(<SupplierReturns />);
  expect(html).toContain("اختيار من الكتالوج"); expect(html).not.toContain('aria-label="اسم ووصف المادة البديلة"');
  state.role = "senior_management"; state.objectState = 0; state.buttons = []; state.pickerRenders = 0;
  html = renderToStaticMarkup(<SupplierReturns />);
  expect(html).not.toContain("حفظ اختيار البديل"); expect(state.pickerRenders).toBe(0);
});

it("does not submit a replacement while the server mode has not loaded", () => {
  state.loading = true;
  renderToStaticMarkup(<SupplierReturns />);
  const button = state.buttons.find(button => button.children === "حفظ اختيار البديل");
  expect(button.disabled).toBe(true); button.onClick(); expect(state.mutations).toHaveLength(0);
});
