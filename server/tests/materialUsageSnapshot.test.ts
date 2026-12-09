import { describe, expect, it } from "vitest";
import { buildMaterialUsageSnapshot } from "../../shared/maintenance-team-tickets/material-usage-snapshot";
import type { MaterialNeed, DeliveryLink } from "../../shared/maintenance-team-tickets/model";
import { formatTicketMaterialsUsed } from "../../client/src/lib/ticketMaterialsUsed";
import { createReportDateFormatter } from "../../client/src/lib/reportTimestamp";

const need = {id:1,catalogItemId:null,name:"وصلة يدوية",unit:"قطعة",used:null,requested:3} as MaterialNeed;
const delivery = {needId:1,deliveryId:20,quantity:3,used:2,returned:1} as DeliveryLink;
const snapshot = (n=need, links=[delivery]) => buildMaterialUsageSnapshot({needs:[n],deliveries:links});
describe("recorded usage remains visible after execution approval",()=>{
  it("keeps manual delivery usage rather than null aggregate usage",()=>{
    const state={needs:[need],deliveries:[delivery]};const before=JSON.stringify(state);
    const result=buildMaterialUsageSnapshot(state);
    expect(result[0].actualDeliveries).toEqual([{deliveryId:20,itemName:"وصلة يدوية",quantity:3,unit:"قطعة",used:2,returned:1}]);
    expect(formatTicketMaterialsUsed(JSON.stringify(result))).toContain("المستخدم: 2 قطعة · المرتجع: 1 قطعة");
    expect(JSON.stringify(state)).toBe(before);
  });
  it("retains independent lots and zero usage without substituting requested quantities",()=>{
    const result=snapshot(need,[delivery,{...delivery,deliveryId:21,quantity:1,used:0,returned:1}]);
    expect(result[0].actualDeliveries?.map(d=>d.used)).toEqual([2,0]);
  });
  it("does not infer unrecorded usage",()=>{
    expect(snapshot(need,[{...delivery,used:null}])[0].actualDeliveries?.[0].used).toBeNull();
    expect(snapshot(need,[])[0]).not.toHaveProperty("actualDeliveries");
  });
  it("preserves the legacy catalog aggregate snapshot",()=>{
    expect(snapshot({...need,catalogItemId:5,used:2})[0]).toEqual({name:need.name,unit:need.unit,used:2,requested:3});
  });
  it("keeps replacement and converted physical units without revaluing or converting",()=>{
    for (const link of [{...delivery,replacementPlanId:8,replacementName:"بديل",physicalUnit:"علبة"},{...delivery,physicalUnit:"علبة",originalEquivalent:6}]) {
      const result=snapshot({...need,catalogItemId:5},[link]);
      expect(result[0].actualDeliveries?.[0]).toMatchObject({quantity:3,used:2,unit:"علبة"});
    }
  });
});
describe("ticket event date uses the Riyadh calendar at midnight",()=>{
  it.each(["ar","en","ur"] as const)("matches UTC and zone-less SQL timestamps in %s",language=>{
    const format=createReportDateFormatter(language);
    const expected=new Intl.DateTimeFormat(language==="ar"?"ar-SA":language==="en"?"en-US":"ur-PK",{timeZone:"Asia/Riyadh",calendar:"gregory",dateStyle:"medium"}).format(new Date("2026-12-10T00:23:00+03:00"));
    expect(format("2026-12-09 21:23:00")).toBe(expected);
    expect(format(new Date("2026-12-09T21:23:00Z"))).toBe(expected);
    expect(format("invalid")).toBe("—");expect(format(null)).toBe("—");
  });
});
