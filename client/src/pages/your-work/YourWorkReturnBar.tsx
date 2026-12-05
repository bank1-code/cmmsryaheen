import { ArrowRight } from "lucide-react";
import { useLocation } from "wouter";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { useYourWorkReturn } from "@/hooks/useYourWorkReturn";

const noPageBack = new Set(["/purchase-orders", "/returns-center", "/external-maintenance", "/scheduled-maintenance/warehouse-requests", "/inventory-operations", "/inventory-settlement-review", "/improvement-ideas"]);
/** Only the focused transaction opened from YourWork gets this missing page-level return control. */
export default function YourWorkReturnBar() {
  const [path] = useLocation();
  const { dir } = useLanguage();
  const { isFromYourWork, backToYourWork, backLabel } = useYourWorkReturn();
  if (!isFromYourWork || !noPageBack.has(path)) return null;
  return <div className="mb-4" dir={dir} data-your-work-return="true">
    <Button type="button" variant="outline" className="gap-2" onClick={() => backToYourWork()}>
      <ArrowRight className={`h-4 w-4 ${dir === "ltr" ? "rotate-180" : ""}`} />{backLabel}
    </Button>
  </div>;
}
