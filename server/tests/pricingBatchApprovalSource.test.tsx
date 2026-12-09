import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect} from "vitest";
import {PricingBatchApprovalSource} from "../../client/src/components/purchase/PricingBatchApprovalSource";
const bundle={id:50,number:"DPB-50",status:"pending_accounting"};
const render=(role:string,source:typeof bundle|undefined)=>renderToStaticMarkup(
 <PricingBatchApprovalSource bundle={source} role={role} language="en"><button>Legacy approval</button><button>Legacy financial PDF</button></PricingBatchApprovalSource>
);
describe("approval controls follow the existing unified source",()=>{
 it.each(['accountant','senior_management','owner','admin'])("routes %s to the unified bundle and hides incompatible legacy writers",role=>{
  const html=render(role,bundle);expect(html).toContain('/delegate-pricing-bundles?approval=50');expect(html).not.toContain('Legacy approval');expect(html).not.toContain('Legacy financial PDF');
 });
 it('preserves the original approval controls for a legacy batch',()=>{
  const html=render('accountant',undefined);expect(html).toContain('Legacy approval');expect(html).toContain('Legacy financial PDF');
 });
 it('shows only the reference to a reader without bundle access',()=>{
  const html=render('purchase_manager',bundle);expect(html).toContain('DPB-50');expect(html).not.toContain('href=');expect(html).not.toContain('Legacy approval');
 });
});
