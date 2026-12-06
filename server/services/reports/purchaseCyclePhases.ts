// ============================================================
// حساب مراحل طلب الشراء على مستوى الطلب ككل (وليس مستوى الصنف)
// ============================================================
// ✅ مصدر حقيقة وحيد لمنطق "مراحل الطلب" في تقرير دورة الشراء.
// نشأت الحاجة لهذا الملف بعد اكتشاف وجود ملفين منفصلين (reports.router.ts
// وpurchase-reports.router.ts) يحملان نسختين مختلفتين تقريبًا من نفس هذا
// المنطق — أحدهما (purchase-reports.router.ts) كان معطَّلًا تمامًا (كود ميت
// لا تستدعيه الواجهة إطلاقًا)، بينما ظل الآخر (reports.router.ts) هو
// المُستخدَم فعليًا لكنه لم يُحدَّث بالإصلاحات. أدى هذا لساعات من التشخيص
// المُتعِب بسبب تعديل الملف الخطأ. راجع docs/CHANGELOG_TECHNICAL.md
// (بند 2026-07-21) للتفاصيل الكاملة لهذه الحادثة.
//
// أي تطوير مستقبلي على مراحل طلب الشراء يجب أن يمر من هنا فقط — لا يجوز
// إنشاء نسخة موازية من هذا المنطق في أي ملف راوتر مباشرة.

export type PurchaseOrderPhaseStatus = "مكتملة" | "قيد التنفيذ" | "بانتظار التنفيذ" | "لم تبدأ";

export interface PurchaseOrderPhase {
  phase: string;
  startAt: Date | null;
  endAt: Date | null;
  durationHours: number | null;
  actor: string;
  actors: { itemName: string; name: string }[];
  status: PurchaseOrderPhaseStatus;
}

/** تُقرِّب مدة بالميلي ثانية إلى ساعات بخانة عشرية واحدة */
export function msToHours(ms: number): number {
  return Math.round((ms / 3600000) * 10) / 10;
}

/**
 * يحسب إحدى الحالات الأربع لمرحلة معيّنة:
 * - "مكتملة": توجد قيمة إنجاز فعلية (doneAt).
 * - "قيد التنفيذ": المرحلة تُطابق حالة الطلب الحالية بالضبط.
 * - "بانتظار التنفيذ": المرحلة التالية مباشرة بعد الحالة الحالية.
 * - "لم تبدأ": غير ذلك.
 */
export function computeStageStatus(
  doneAt: unknown,
  isCurrentActive: boolean,
  isNextInQueue: boolean
): PurchaseOrderPhaseStatus {
  if (doneAt) return "مكتملة";
  if (isCurrentActive) return "قيد التنفيذ";
  if (isNextInQueue) return "بانتظار التنفيذ";
  return "لم تبدأ";
}

export interface PurchaseOrderForPhases {
  createdAt: string | Date;
  status: string;
  reviewedAt?: string | Date | null;
  accountingApprovedAt?: string | Date | null;
  managementApprovedAt?: string | Date | null;
}

type ApprovalTimestamp = string | Date | null;
export interface PurchaseApprovalBatch {
  id: number; purchaseOrderId: number; status: string;
  submittedAt?: ApprovalTimestamp;
  accountingApprovedAt?: ApprovalTimestamp; accountingApprovedById?: number | null;
  managementApprovedAt?: ApprovalTimestamp; managementApprovedById?: number | null;
}
export interface PurchaseItemFinancialEvidence {
  itemId: number; itemName: string; itemStatus: string;
  source: "batch" | "legacy" | "missing";
  batchStatus: string | null;
  pricingSubmittedAt: Date | null;
  accountingApprovedAt: Date | null; accountingApprovedBy: string | null;
  managementApprovedAt: Date | null; managementApprovedBy: string | null;
}
function approvalDate(value: ApprovalTimestamp | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value instanceof Date ? value.getTime() : value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** A batch-bound item never borrows another batch or the order's summary approval. */
export function purchaseItemFinancialEvidence(
  po: PurchaseOrderForPhases & { id: number; accountingApprovedById?: number | null; managementApprovedById?: number | null },
  item: { id: number; purchaseOrderId: number; itemName: string; status: string; batchId?: number | null; reviewRole?: string | null },
  batches: ReadonlyMap<number, PurchaseApprovalBatch>,
  users: ReadonlyMap<number, string>,
): PurchaseItemFinancialEvidence {
  const batch = item.batchId == null ? undefined : batches.get(Number(item.batchId));
  const belongs = item.purchaseOrderId === po.id;
  const matched = belongs && batch?.purchaseOrderId === po.id ? batch : undefined;
  // Historical unbatched items retain their recorded whole-order approvals.
  // A newly routed, not-yet-priced sibling has no such approval evidence.
  const legacy = belongs && item.batchId == null && item.reviewRole == null;
  const source = matched ?? (legacy ? po : null);
  const name = (id: number | null | undefined) => id == null ? null : users.get(Number(id)) || null;
  return {
    itemId: item.id, itemName: item.itemName, itemStatus: item.status,
    source: matched ? "batch" : legacy ? "legacy" : "missing",
    batchStatus: matched?.status ?? null,
    pricingSubmittedAt: approvalDate(matched?.submittedAt),
    accountingApprovedAt: approvalDate(source?.accountingApprovedAt),
    accountingApprovedBy: name(source?.accountingApprovedById),
    managementApprovedAt: approvalDate(source?.managementApprovedAt),
    managementApprovedBy: name(source?.managementApprovedById),
  };
}

function financialOrderPhases(
  evidence: readonly PurchaseItemFinancialEvidence[],
  reviewStart: number | null,
  poStatus: string,
  now: number,
): { accounting: PurchaseOrderPhase; management: PurchaseOrderPhase } {
  const phase = (stage: "accounting" | "management"): PurchaseOrderPhase => {
    // A later rejection does not erase an earlier recorded approval; an item
    // rejected before this stage does not keep the remaining items pending.
    const active = evidence.filter(item => !["rejected", "cancelled"].includes(item.itemStatus)
      || (stage === "accounting" ? item.accountingApprovedAt : item.managementApprovedAt) !== null);
    const dates = active.map(item => stage === "accounting" ? item.accountingApprovedAt : item.managementApprovedAt);
    const completed = dates.filter((date): date is Date => date !== null);
    const allDone = active.length > 0 && completed.length === active.length;
    const prior = active.flatMap(item => item.accountingApprovedAt ? [item.accountingApprovedAt.getTime()] : []);
    const start = stage === "accounting" ? reviewStart : prior.length ? Math.min(...prior) : null;
    const end = allDone ? Math.max(...completed.map(date => date.getTime())) : null;
    const current = active.length > 0 && (completed.length > 0 || active.some(item => item.batchStatus === `pending_${stage}`) || poStatus === `pending_${stage}`);
    const next = active.length > 0 && (stage === "accounting" ? poStatus === "pending_estimate" : poStatus === "pending_accounting");
    const status = computeStageStatus(end, current, next);
    const actors = active.map(item => ({ itemName: item.itemName,
      name: (stage === "accounting" ? item.accountingApprovedBy : item.managementApprovedBy) || "لم يتم التعيين" }));
    return {
      phase: stage === "accounting" ? "موافقة الحسابات" : "موافقة الإدارة",
      startAt: start == null ? null : new Date(start), endAt: end == null ? null : new Date(end),
      durationHours: start != null && end != null && end >= start ? msToHours(end - start)
        : status === "قيد التنفيذ" && start != null && now >= start ? msToHours(now - start) : null,
      actor: Array.from(new Set(actors.map(actor => actor.name))).join("، ") || "لم يتم التعيين",
      actors, status,
    };
  };
  return { accounting: phase("accounting"), management: phase("management") };
}

/**
 * يحسب مراحل طلب الشراء الأربع (على مستوى الطلب ككل، لا الصنف):
 * إنشاء الطلب، مراجعة الأصناف، موافقة الحسابات، موافقة الإدارة.
 *
 * لا تشمل هذه الدالة عمدًا مراحل التسعير/الشراء/الاستلام لأنها تختلف فعليًا
 * من صنف لآخر ضمن نفس الطلب (قد يُنفِّذها مناديب/موظفون مختلفون) — تفصيلها
 * الكامل يبقى في تقرير الأصناف المنفصل (itemsReport)، وليس هنا.
 */
export function computePurchaseOrderPhases(
  po: PurchaseOrderForPhases,
  names: {
    requestedBy: string;
    reviewedBy?: string | null;
    accountingApprovedBy?: string | null;
    managementApprovedBy?: string | null;
    itemReviews?: Array<{ itemName: string; status: string; reviewRole?: string | null; reviewedById?: number | null; reviewedAt?: string | Date | null; reviewerName?: string | null }>;
    itemFinancialEvidence?: readonly PurchaseItemFinancialEvidence[];
  }
): PurchaseOrderPhase[] {
  const NOT_ASSIGNED = "لم يتم التعيين";
  const now = Date.now();
  const t0 = new Date(po.createdAt).getTime();
  const routedReviews = (names.itemReviews || []).filter(item => item.reviewRole != null && item.status !== "cancelled");
  const reviewTimes = routedReviews.filter(item => item.reviewedById != null && item.reviewedAt).map(item => new Date(item.reviewedAt!).getTime()).filter(Number.isFinite);
  const allItemReviewsComplete = routedReviews.length > 0 && reviewTimes.length === routedReviews.length;
  const tReview = routedReviews.length ? allItemReviewsComplete ? Math.max(...reviewTimes) : null : po.reviewedAt ? new Date(po.reviewedAt).getTime() : null;
  const accountingReviewStart = routedReviews.length ? reviewTimes.length ? Math.min(...reviewTimes) : null : tReview;
  const t1 = po.accountingApprovedAt ? new Date(po.accountingApprovedAt).getTime() : null;
  const t2 = po.managementApprovedAt ? new Date(po.managementApprovedAt).getTime() : null;

  const reviewStatus = routedReviews.length ? computeStageStatus(tReview, !["draft", "closed", "rejected"].includes(po.status), po.status === "draft") : computeStageStatus(po.reviewedAt, po.status === "pending_review", po.status === "draft");
  const reviewRoles: Record<string, string> = { general_maintenance_manager: "الصيانة العامة والتشغيل", construction_procurement_manager: "الإنشاءات", senior_management: "الإدارة العليا" };
  const reviewActors = routedReviews.length ? routedReviews.map(item => ({ itemName: item.itemName, name: item.reviewerName || reviewRoles[item.reviewRole || ""] || NOT_ASSIGNED })) : [{ itemName: "", name: names.reviewedBy || NOT_ASSIGNED }];
  const accountingStatus = computeStageStatus(po.accountingApprovedAt, po.status === "pending_accounting", po.status === "pending_estimate");
  const managementStatus = computeStageStatus(po.managementApprovedAt, po.status === "pending_management", po.status === "pending_accounting");
  const financial = names.itemFinancialEvidence
    ? financialOrderPhases(names.itemFinancialEvidence, accountingReviewStart, po.status, now) : null;

  return [
    {
      phase: "إنشاء الطلب",
      startAt: new Date(po.createdAt),
      endAt: new Date(po.createdAt),
      durationHours: 0,
      actor: names.requestedBy,
      actors: [{ itemName: "", name: names.requestedBy }],
      status: "مكتملة",
    },
    {
      phase: "مراجعة الأصناف",
      startAt: new Date(po.createdAt),
      endAt: tReview ? new Date(tReview) : null,
      durationHours: tReview
        ? msToHours(tReview - t0)
        : (reviewStatus === "قيد التنفيذ" ? msToHours(now - t0) : null),
      actor: Array.from(new Set(reviewActors.map(actor => actor.name))).join("، "),
      actors: reviewActors,
      status: reviewStatus,
    },
    financial?.accounting ?? {
      phase: "موافقة الحسابات",
      startAt: accountingReviewStart ? new Date(accountingReviewStart) : null,
      endAt: t1 ? new Date(t1) : null,
      durationHours: (accountingReviewStart && t1)
        ? msToHours(Math.max(0, t1 - accountingReviewStart))
        : (accountingStatus === "قيد التنفيذ" && accountingReviewStart ? msToHours(now - accountingReviewStart) : null),
      actor: names.accountingApprovedBy || NOT_ASSIGNED,
      actors: [{ itemName: "", name: names.accountingApprovedBy || NOT_ASSIGNED }],
      status: accountingStatus,
    },
    financial?.management ?? {
      phase: "موافقة الإدارة",
      startAt: t1 ? new Date(t1) : null,
      endAt: t2 ? new Date(t2) : null,
      durationHours: (t1 && t2)
        ? msToHours(t2 - t1)
        : (managementStatus === "قيد التنفيذ" && t1 ? msToHours(now - t1) : null),
      actor: names.managementApprovedBy || NOT_ASSIGNED,
      actors: [{ itemName: "", name: names.managementApprovedBy || NOT_ASSIGNED }],
      status: managementStatus,
    },
  ];
}
