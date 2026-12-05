import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ path: "/external-maintenance", from: false, dir: "rtl", back: vi.fn(), buttons: [] as any[] }));
vi.mock("wouter", () => ({ useLocation: () => [f.path, vi.fn()] }));
vi.mock("../../client/src/contexts/LanguageContext", () => ({ useLanguage: () => ({ dir: f.dir }) }));
vi.mock("../../client/src/hooks/useYourWorkReturn", () => ({ useYourWorkReturn: () => ({ isFromYourWork: f.from, backToYourWork: f.back, backLabel: "العودة إلى أعمالك" }) }));
vi.mock("../../client/src/components/ui/button", () => ({ Button: ({ children, ...props }: any) => { f.buttons.push(props); return <button {...props}>{children}</button>; } }));
import YourWorkReturnBar from "../../client/src/pages/your-work/YourWorkReturnBar";
beforeEach(() => { f.from = false; f.path = "/external-maintenance"; f.dir = "rtl"; f.buttons = []; f.back.mockReset(); });
const render = () => renderToStaticMarkup(<YourWorkReturnBar />);
describe("Your Work return control for transaction pages without a page back", () => {
  it.each(["/purchase-orders", "/returns-center", "/external-maintenance", "/scheduled-maintenance/warehouse-requests", "/inventory-operations", "/inventory-settlement-review", "/improvement-ideas"])("adds a working return control only for a verified YourWork visit to %s", path => {
    f.path = path;
    expect(render()).toBe(""); expect(f.buttons).toHaveLength(0);
    f.from = true;
    expect(render()).toContain("data-your-work-return");
    expect(f.buttons).toHaveLength(1); f.buttons[0].onClick(); expect(f.back).toHaveBeenCalledTimes(1);
  });
  it.each(["/maintenance-team-tickets", "/tickets/12", "/purchase-orders/12", "/purchase-orders/edit-draft/12", "/purchase-packages/4", "/delegate-pricing-bundles", "/warehouse/receive-v2", "/your-work", "/login", "/inventory"])("does not introduce an unguarded or duplicate return control on %s", path => {
    f.path = path; f.from = true; expect(render()).toBe(""); expect(f.buttons).toHaveLength(0);
  });
  it("keeps the return icon aligned with the current language direction", () => {
    f.from = true; expect(render()).toContain('dir="rtl"');
    f.dir = "ltr"; const html = render(); expect(html).toContain('dir="ltr"'); expect(html).toContain("rotate-180");
  });
});
