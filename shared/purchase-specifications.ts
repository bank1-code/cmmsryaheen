import { z } from "zod";

export const CONSTRUCTION_SPECIFICATION_ROLE = "construction_procurement_manager";
export const MAX_SPECIFICATION_REJECTION_PHOTOS = 4;
export const MAX_SPECIFICATION_REJECTION_PHOTO_BYTES = 10 * 1024 * 1024;
export type SpecificationRejectionPhoto = { id: number; fileKey: string; fileUrl: string };
const rejectionPhotoKey = z.string().trim().min(1).max(500)
  .regex(/^cmms\/uploads\/u-[1-9][0-9]*\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp|gif)$/i, "اختر صورة مرفوعة من جهازك");
export type SpecificationActor = { id: number; role: string; isActive?: number | boolean };
const active = (actor?: SpecificationActor | null) => !!actor && Number.isSafeInteger(actor.id) && actor.id > 0 && (actor.isActive === 1 || actor.isActive === true);
export function canReviewPurchaseSpecifications(actor?: SpecificationActor | null): boolean {
  return active(actor) && ["owner", "admin", CONSTRUCTION_SPECIFICATION_ROLE].includes(actor!.role);
}
export function canViewPurchaseSpecifications(actor?: SpecificationActor | null): boolean {
  return canReviewPurchaseSpecifications(actor) || (active(actor) && actor!.role === "senior_management");
}
export function canReadSpecificationReturns(actor?: SpecificationActor | null): boolean {
  return active(actor) && ["owner", "admin", "warehouse", "senior_management"].includes(actor!.role);
}
export const specificationListInput = z.object({
  page: z.number().int().positive().default(1),
  pageSize: z.number().int().positive().max(50).default(20),
  search: z.string().trim().max(200).optional(),
}).default({ page: 1, pageSize: 20 });
export const specificationDecisionInput = z.object({
  id: z.number().int().positive(), revision: z.number().int().nonnegative(),
  decision: z.enum(["approved", "rejected"]), notes: z.string().trim().max(2000).optional(),
  // Omitted by older clients: their rejection continues to cover the complete lot.
  rejectedQuantity: z.number().finite().positive().max(999999999.999)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.00001, "الكمية تقبل ثلاث منازل عشرية فقط").optional(),
  rejectionPhotoKeys: z.array(rejectionPhotoKey).max(MAX_SPECIFICATION_REJECTION_PHOTOS, "يمكن إرفاق أربع صور فقط")
    .refine(keys => new Set(keys).size === keys.length, "لا يمكن تكرار الصورة نفسها").optional(),
}).superRefine((input, context) => {
  if (input.decision !== "rejected" && input.rejectionPhotoKeys?.length) {
    context.addIssue({ code: "custom", path: ["rejectionPhotoKeys"], message: "صور عدم المطابقة تخص قرار الرفض فقط" });
  }
});
