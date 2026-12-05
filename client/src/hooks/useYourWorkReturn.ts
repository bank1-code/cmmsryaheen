import { useHistoryState } from "wouter/use-browser-location";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { YOUR_WORK_PATH } from "@shared/your-work";
import { readYourWorkOrigin, returnToYourWork } from "@/lib/your-work-navigation";

export function useYourWorkReturn() {
  const { authenticatedUser, loading } = useAuth();
  const { language } = useLanguage();
  const [path, navigate] = useLocation();
  const search = useSearch();
  const state = useHistoryState();
  const address = typeof window === "undefined" ? `${path}${search ? `?${search}` : ""}`
    : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const origin = !loading ? readYourWorkOrigin(state, authenticatedUser, address) : null;
  return {
    isFromYourWork: !!origin,
    returnHref: YOUR_WORK_PATH,
    backLabel: language === "ar" ? "العودة إلى أعمالك" : language === "ur" ? "اپنے کاموں پر واپس" : "Back to your work",
    backToYourWork: () => !loading && returnToYourWork(authenticatedUser, navigate),
  };
}
