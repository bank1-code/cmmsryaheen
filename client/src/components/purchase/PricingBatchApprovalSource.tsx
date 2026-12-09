import type { ReactNode } from "react";
import { isDelegateRole } from "@shared/roles";

/** Presentation routing only; approval and PDF authorization remain on the server. */
export function PricingBatchApprovalSource({bundle,role,language,children}:{
  bundle?:{id:number;number:string;status:string};role:string;language:string;children:ReactNode;
}) {
  if (!bundle) return <>{children}</>;
  const reviewer = ["owner","admin","accountant","senior_management"].includes(role);
  return <div className="rounded-lg border bg-muted/40 p-3 space-y-2">
    <p className="text-sm">{language==="ar"?"تُراجع هذه الدفعة من حزمة التسعير الموحدة":language==="ur"?"اس بیچ کا جائزہ مشترکہ قیمت بنڈل سے لیا جاتا ہے":"This batch is reviewed through its unified pricing bundle"}: <bdi>{bundle.number}</bdi></p>
    {(reviewer || isDelegateRole(role)) && <a className="inline-flex rounded-md border px-3 py-2 text-sm hover:bg-muted" href={reviewer?`/delegate-pricing-bundles?approval=${bundle.id}`:"/delegate-pricing-bundles"}>
      {language==="ar"?"فتح حزمة التسعير":language==="ur"?"قیمت کا بنڈل کھولیں":"Open pricing bundle"}
    </a>}
  </div>;
}
