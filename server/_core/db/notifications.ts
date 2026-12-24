import {isNotificationManager,ticketAlertPath} from "@shared/ticket-notifications";
import {technicianAssignment,currentTechnician,ticketInbox,recordManagementEvent,type AlertEvent} from "../../services/notifications/ticket-policy";
import {readScopeChunks} from "../authz/read-batch";
import {branchWhere} from "../authz/branch-scope";
import { IT_TICKET_ARRIVAL_EVENT } from "@shared/itTeamWorkflow";
import { pricingBundleApprovalNotificationPath } from "@shared/delegate-pricing-bundles";
// ============================================================
// db/notifications.ts — الإشعارات واشتراكات Push
// (مُقسَّم من db.ts الأصلي حسب المجال الوظيفي)
// ============================================================
import { eq, desc, and, sql, count, inArray } from "drizzle-orm";
import { users, purchaseOrders, purchaseOrderItems, notifications, pushSubscriptions } from "../../../drizzle/schema";
import { APP_ROLE, isItTeamRole } from '../../../shared/roles';


import { getDb } from "./client";
import { getUserById } from "./deletes";

// ============================================================
// NOTIFICATIONS
// ============================================================
// Lazy import to avoid circular deps
let _webPush: typeof import('../../services/notifications/webPush') | null = null;
async function getWebPush() {
  if (!_webPush) _webPush = await import('../../services/notifications/webPush');
  return _webPush;
}

// Lazy import to avoid circular deps (translation engine also touches the db layer)
let _translationEngine: typeof import('../../services/translation/translationEngine') | null = null;
async function getTranslationEngine() {
  if (!_translationEngine) _translationEngine = await import('../../services/translation/translationEngine');
  return _translationEngine;
}

/**
 * كل عناوين/رسائل الإشعارات في الكود مكتوبة يدوياً بالعربية (انظر جميع نداءات
 * createNotification عبر tickets/purchase/inventory routers). لضمان وصول
 * الإشعار مترجَماً لأي مستخدم يفضّل الإنجليزية أو الأردية، نمرّر محتوى كل
 * إشعار جديد لمحرك الترجمة المركزي (نفس الآلية المستخدمة لعناوين/أوصاف
 * البلاغات) — تعمل في الخلفية (fire-and-forget) ولا تُبطئ إنشاء الإشعار.
 */
function queueNotificationTranslation(notificationId: number, title: string, message: string, userId: number) {
  getTranslationEngine().then(te => {
    te.queueTranslation({
      entityType: "NOTIFICATION",
      entityId: notificationId,
      fields: [
        { fieldName: "title", text: title },
        { fieldName: "message", text: message },
      ],
      sourceLanguage: "ar",
      userId,
    }).catch(e => console.error("[Notifications] Queue translation failed:", e));
  }).catch(() => {});
}

export async function createNotification(data: { userId: number; title: string; message: string; type?: string; eventKey?: string; relatedTicketId?: number; relatedPoId?: number; allowSeniorManagement?: boolean; allowItManager?: boolean }) {
  const db = await getDb();
  if (!db) return;

  // ── Restricted-role notification policies ───────────────────────────────
  // Senior Management receives only its explicit purchase-approval exception.
  // مدير IT وأعضاء الفريق يتلقون فقط إشعار وصول تذكرة صيانة إلى تقنية المعلومات.
  // Default-deny here prevents purchase/SLA/closure/warehouse/general broadcasts
  // from leaking to either IT role when future notification call sites are added.
  const recipient = await getUserById(data.userId);
  if (!recipient?.isActive) return;
  if (data.relatedTicketId) {
    // Only the verified lifecycle writer below can issue management alerts.
    if (!data.relatedPoId && isNotificationManager(recipient.role)) return;
    if (recipient.role === "technician" && !await currentTechnician(db, data.userId, data.relatedTicketId, data.eventKey)) return;
  }
  if (recipient?.role === "purchase_manager") {
    const {allowBranchNotification}=await import("../authz/branch-scope");
    if (!await allowBranchNotification(data.userId,data)) return;
  }
  if (recipient?.role === APP_ROLE.SENIOR_MANAGEMENT && !data.allowSeniorManagement) {
    console.warn(
      `[Notifications] Blocked notification to senior_management (userId=${data.userId}): "${data.title}" — not in the allowed exception list.`
    );
    return;
  }
  if (isItTeamRole(recipient?.role) && (!data.allowItManager || data.eventKey !== IT_TICKET_ARRIVAL_EVENT)) {
    console.warn(
      `[Notifications] Blocked notification to IT team (userId=${data.userId}): "${data.title}" — only IT ticket arrival notifications are allowed.`
    );
    return;
  }

  const [notifInsertResult] = await db.insert(notifications).values({
    userId: data.userId,
    title: data.title,
    message: data.message,
    type: data.type as any,
    eventKey: data.eventKey || null,
    relatedTicketId: data.relatedTicketId,
    relatedPoId: data.relatedPoId,
  });
  if (notifInsertResult?.insertId) {
    queueNotificationTranslation(notifInsertResult.insertId, data.title, data.message, data.userId);
  }

  // ── تعميم تلقائي لـ"مدير المستودع الغذائي" على أي تحديث لاحق لطلب اعتمده ──
  // هذا الدور لا يستقبل أي إشعار عام (كـ"طلب جديد بانتظار المراجعة")، لكن لازم
  // يعرف بأي تطور لاحق يحصل على طلب هو شخصيًا اعتمده (reviewedById بجدول الطلب).
  // نطبّقها هنا مركزياً بدل تكرارها بكل نقطة إشعار بدورة الشراء.
  if (data.relatedPoId) {
    const poRows = await db.select({ reviewedById: purchaseOrders.reviewedById })
      .from(purchaseOrders).where(eq(purchaseOrders.id, data.relatedPoId)).limit(1);
    const reviewerId = poRows[0]?.reviewedById;
    if (reviewerId && reviewerId !== data.userId) {
      const reviewer = await getUserById(reviewerId);
      if (reviewer?.role === "food_warehouse_manager" || reviewer?.role === "warehouse") {
        const [reviewerNotifResult] = await db.insert(notifications).values({
          userId: reviewerId,
          title: data.title,
          message: data.message,
          type: data.type as any,
          eventKey: data.eventKey || null,
          relatedTicketId: data.relatedTicketId,
          relatedPoId: data.relatedPoId,
        });
        if (reviewerNotifResult?.insertId) {
          queueNotificationTranslation(reviewerNotifResult.insertId, data.title, data.message, reviewerId);
        }
        getWebPush().then(wp => {
          const url = `/purchase-orders/${data.relatedPoId}`;
          wp.sendPushToUser(reviewerId, {
            title: data.title, body: data.message, type: data.type || "info",
            tag: `notif-${reviewerId}-${Date.now()}`, url,
          }).catch(() => {});
        }).catch(() => {});
      }
    }
  }

  // Send Web Push notification asynchronously (fire-and-forget)
  getWebPush().then(wp => {
    const url = pricingBundleApprovalNotificationPath(data.eventKey) ?? (data.relatedTicketId ? ticketAlertPath(recipient.role, data.relatedTicketId) :
                data.relatedPoId ? `/purchase-orders/${data.relatedPoId}` : "/notifications");
    wp.sendPushToUser(data.userId, {
      title: data.title,
      body: data.message,
      type: data.type || "info",
      tag: `notif-${data.userId}-${notifInsertResult?.insertId || Date.now()}`,
      url,
    }).catch(() => {}); // Ignore push errors
  }).catch(() => {});
}

// Commit inbox entries before attempting external delivery. A push failure must
// never make the user retry a successfully saved ticket.
export async function notifyManagementTicketEvent(ticketId: number, actorId: number, event: AlertEvent) {
  try {
    const db = await getDb();
    if (!db) return;
    const rows = await db.transaction(tx => recordManagementEvent(tx, ticketId, actorId, event));
    if (!rows.length) return;
    for (const row of rows) queueNotificationTranslation(row.id, row.title, row.message, row.userId);
    const first = rows[0];
    const subscriptions = await readScopeChunks<typeof pushSubscriptions.$inferSelect>(
      rows.map(row => row.userId),
      ids => db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, ids))
    );
    if (subscriptions.length) {
      const wp = await getWebPush();
      void wp.sendPushToRoles(subscriptions, {
        title: first.title, body: first.message, type: first.type,
        tag: `ticket-${ticketId}-${event}`, url: ticketAlertPath(first.role, ticketId),
      }).catch(error => console.error("[Notifications] Ticket push failed", error));
    }
  } catch (error) {
    console.error("[Notifications] Ticket milestone failed", ticketId, event, error);
  }
}

export async function getUserNotifications(userId: number, eventKey?: string) {
  const db = await getDb();
  if (!db) return [];
  const predicate = eventKey
    ? and(eq(notifications.userId, userId), eq(notifications.eventKey, eventKey))
    : eq(notifications.userId, userId);
  return db.select().from(notifications).where(and(branchWhere("notifications"),ticketInbox(userId),predicate)).orderBy(desc(notifications.createdAt),desc(notifications.id)).limit(50);
}

export async function markNotificationRead(id: number, userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(notifications).set({ isRead: 1 }).where(and(branchWhere("notifications"),ticketInbox(userId),eq(notifications.id, id), eq(notifications.userId, userId)));
}

export async function markAllNotificationsRead(userId: number, eventKey?: string) {
  const db = await getDb();
  if (!db) return;
  const predicate = eventKey
    ? and(eq(notifications.userId, userId), eq(notifications.eventKey, eventKey))
    : eq(notifications.userId, userId);
  await db.update(notifications).set({ isRead: 1 }).where(and(branchWhere("notifications"),ticketInbox(userId),predicate));
}

export async function getUnreadNotificationCount(userId: number, eventKey?: string) {
  const db = await getDb();
  if (!db) return 0;
  const predicate = eventKey
    ? and(eq(notifications.userId, userId), eq(notifications.eventKey, eventKey), eq(notifications.isRead, 0))
    : and(eq(notifications.userId, userId), eq(notifications.isRead, 0));
  const result = await db.select({ cnt: count() }).from(notifications).where(and(branchWhere("notifications"),ticketInbox(userId),predicate));
  return result[0]?.cnt || 0;
}

// ============================================================
// PUSH SUBSCRIPTIONS
// ============================================================
export async function savePushSubscription(data: {
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}) {
  const db = await getDb();
  if (!db) return null;
  // Upsert by endpoint
  const existing = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, data.endpoint)).limit(1);
  if (existing.length > 0) {
    await db.update(pushSubscriptions).set({ userId: data.userId, p256dh: data.p256dh, auth: data.auth }).where(eq(pushSubscriptions.endpoint, data.endpoint));
    return existing[0].id;
  }
  const result = await db.insert(pushSubscriptions).values(data);
  return result[0].insertId;
}

export async function deletePushSubscription(endpoint: string, userId?: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(pushSubscriptions).where(userId == null ? eq(pushSubscriptions.endpoint, endpoint)
    : and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
}

export async function getPushSubscriptionsByUser(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
}

export async function getAllPushSubscriptions() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(pushSubscriptions);
}

export async function getAllPOItems() {
  const db = await getDb();
  if (!db) return [];
  const items = await db.select().from(purchaseOrderItems).where(branchWhere("purchase_order_items")).orderBy(desc(purchaseOrderItems.createdAt));
  return items.map(i => ({
    ...i,
    estimatedById: i.estimatedById ? Number(i.estimatedById) : null,
    delegateId: i.delegateId ? Number(i.delegateId) : null,
    purchasedById: i.purchasedById ? Number(i.purchasedById) : null,
    receivedById: i.receivedById ? Number(i.receivedById) : null,
    deliveredById: i.deliveredById ? Number(i.deliveredById) : null,
    deliveredToId: i.deliveredToId ? Number(i.deliveredToId) : null,
  }));
}


/** Recheck recipient and assignment after the workflow transaction commits. */
export async function pushCommittedTechAlerts(ids: number[]) {
  const db = await getDb();
  if (!db || !ids.length) return;
  const rows = await readScopeChunks<typeof notifications.$inferSelect>(ids, chunk =>
    db.select({ notification: notifications }).from(notifications)
      .innerJoin(users, eq(users.id, notifications.userId))
      .where(and(inArray(notifications.id, chunk), eq(users.role, "technician"),
        eq(users.isActive, 1), technicianAssignment(sql`notifications.userId`, sql`notifications.relatedTicketId`, sql`notifications.eventKey`)))
      .then(result => result.map(r => r.notification))
  );
  if (!rows.length) return;
  const wp = await getWebPush();
  for (const row of rows) {
    if (!row.relatedTicketId) continue;
    queueNotificationTranslation(row.id, row.title, row.message, row.userId);
    await wp.sendPushToUser(row.userId, {
      title: row.title, body: row.message, type: row.type, tag: "ticket-alert-" + row.id,
      url: ticketAlertPath("technician", row.relatedTicketId),
    });
  }
}
