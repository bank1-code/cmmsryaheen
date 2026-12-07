import type { PurchaseReviewRole } from "./purchase-item-review";

export const purchaseReviewRoleLabels: Record<
  "ar" | "en" | "ur",
  Record<PurchaseReviewRole, string>
> = {
  ar: {
    general_maintenance_manager: "مدير الصيانة العامة",
    construction_procurement_manager: "الإنشاءات",
    senior_management: "أخرى — الإدارة العليا",
  },
  en: {
    general_maintenance_manager: "General Maintenance Manager",
    construction_procurement_manager: "Construction",
    senior_management: "Other — Senior management",
  },
  ur: {
    general_maintenance_manager: "جنرل مینٹیننس مینیجر",
    construction_procurement_manager: "تعمیرات",
    senior_management: "دیگر — اعلیٰ انتظامیہ",
  },
};
