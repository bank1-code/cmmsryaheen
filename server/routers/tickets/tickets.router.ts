import { readItMemberTasks } from "./it-member-tasks";
import { TICKET_CREATED } from "@shared/ticket-notifications";
import { isTicketReporterRole } from "@shared/roles";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, protectedProcedure, ticketProcedure } from "../_shared/procedures";
import { APP_ROLE, MAINTENANCE_MANAGER_FAMILY, MAINTENANCE_RESPONSIBLE_DEPARTMENT } from "@shared/roles";
import { detectLanguage, type SupportedLanguage } from "../../services/translation/translation";
import { queueTranslation, translationCache } from "../../services/translation/translationEngine";
import { localizeNamedRecords } from "../../services/translation/localizedMasterData";
import * as db from "../../_core/db";
import { prepareIdeaExecution, linkCreatedExecution, assertNotTrackedIdeaSource } from "../../services/improvement-ideas/execution";
import { assertTicketReadable, isRoleDeniedFromTickets } from "./tickets.access";
import { saveTicketCreationAttachments, ticketCreationAttachmentSchema } from "./ticket-creation-attachments";



function queueTicketHistoryTranslations(rows: any[], userId: number) {
  for (const row of rows) {
    const notes = String(row?.notes || "").trim();
    if (!notes || !row?.id) continue;
    void detectLanguage(notes)
      .then((sourceLanguage) => queueTranslation({
        entityType: "TICKET_STATUS_HISTORY",
        entityId: Number(row.id),
        fields: [{ fieldName: "notes", text: notes }],
        sourceLanguage,
        userId,
      }))
      .catch((error) => console.error("[TICKET_STATUS_HISTORY] Queue translation failed:", error));
  }
}

async function resolveCenterCategoryForTicket(categoryId?: number | null) {
  if (!categoryId) return null;
  const category = await db.getCenterCategoryById(categoryId);
  if (!category) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "التصنيف المحدد غير موجود" });
  }
  if (!category.isActive) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "التصنيف المحدد غير نشط" });
  }
  return category;
}

function legacyCategoryForCenterCategory(category: any) {
  // Keep the legacy ENUM only as a compatibility shadow until historical migration.
  // IT must remain `it` because existing routing/report code still relies on it; all
  // ordinary Center Categories use `general` in the legacy column.
  return category?.systemKey === "it" ? "it" : "general";
}

async function localizeTicketDisplayRows(rows: any[], language: SupportedLanguage) {
  if (!rows.length) return rows;

  const userSources = new Map<number, string>();
  const categorySources = new Map<number, string>();
  const collect = (ticket: any) => {
    if (ticket?.assignedToId && ticket.assignedToUserName) userSources.set(Number(ticket.assignedToId), String(ticket.assignedToUserName));
    if (ticket?.reportedById && ticket.reportedByName) userSources.set(Number(ticket.reportedById), String(ticket.reportedByName));
    if (ticket?.categoryId && ticket.centerCategoryName) categorySources.set(Number(ticket.categoryId), String(ticket.centerCategoryName));
    if (Array.isArray(ticket?.children)) ticket.children.forEach(collect);
  };
  rows.forEach(collect);

  const localizedUsers = await localizeNamedRecords(
    "USER",
    Array.from(userSources, ([id, name]) => ({ id, name })),
    language,
  );
  const localizedCategories = await localizeNamedRecords(
    "CENTER_CATEGORY",
    Array.from(categorySources, ([id, name]) => ({ id, name })),
    language,
  );
  const userNameById = new Map(localizedUsers.map((entry) => [entry.id, entry.name]));
  const categoryNameById = new Map(localizedCategories.map((entry) => [entry.id, entry.name]));

  const apply = (ticket: any): any => ({
    ...ticket,
    ...(ticket?.assignedToId && userNameById.has(Number(ticket.assignedToId))
      ? { assignedToUserName: userNameById.get(Number(ticket.assignedToId)) }
      : {}),
    ...(ticket?.reportedById && userNameById.has(Number(ticket.reportedById))
      ? { reportedByName: userNameById.get(Number(ticket.reportedById)) }
      : {}),
    ...(ticket?.categoryId && categoryNameById.has(Number(ticket.categoryId))
      ? { centerCategoryName: categoryNameById.get(Number(ticket.categoryId)) }
      : {}),
    ...(Array.isArray(ticket?.children) ? { children: ticket.children.map(apply) } : {}),
  });
  return rows.map(apply);
}

async function localizeTicketDetail(ticket: any, language: SupportedLanguage) {
  if (!ticket?.categoryId || !ticket?.centerCategoryName) return ticket;
  const [category] = await localizeNamedRecords(
    "CENTER_CATEGORY",
    [{ id: Number(ticket.categoryId), name: String(ticket.centerCategoryName) }],
    language,
  );
  return { ...ticket, centerCategoryName: category?.name || ticket.centerCategoryName };
}

export const ticketsRouter = router({
  myItTasks: protectedProcedure.input(z.object({
    page: z.number().int().positive().max(1_000_000).default(1),
    ticketId: z.number().int().positive().optional(),
    taskId: z.number().int().positive().optional(),
  })).query(async ({ ctx, input }) => {
    const actor = ctx.authenticatedUser ?? ctx.user;
    if (actor.role !== APP_ROLE.IT_MEMBER || actor.isActive !== 1)
      throw new TRPCError({ code: "FORBIDDEN", message: "هذه المهام لعضو تقنية المعلومات المكلّف فقط" });
    const connection = await db.getDb();
    if (!connection) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return readItMemberTasks(query => connection.execute(query), actor.id, input);
  }),
  list: protectedProcedure.input(z.object({
    status: z.string().optional(),
    priority: z.string().optional(),
    siteId: z.number().optional(),
    sectionId: z.number().optional(),
    assetId: z.number().optional(),
    search: z.string().optional(),
    categoryId: z.number().int().positive().optional(),
    category: z.string().optional(),
    assignedTechnicianId: z.number().optional(),
    assignedToId: z.number().optional(), // Phase 2: filter by user-based assignment
    maintenanceResponsibleDepartment: z.enum([
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.GENERAL,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.CONSTRUCTION,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.IT,
    ]).optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const role = ctx.user.role;
    // ✅ إغلاق فجوة الواجهة/الخادم: أدوار محجوبة عن البلاغات بالواجهة كانت ترى الكل هنا
    if (isRoleDeniedFromTickets(role)) return [];
    let filters: any = { ...(input || {}) };
    if (isTicketReporterRole(role)) filters.reportedById = ctx.user.id;
    else if (role === APP_ROLE.TECHNICIAN) filters.assignedToId = ctx.user.id;
    else if (role === APP_ROLE.IT_MEMBER) filters.itMemberScopeUserId = ctx.user.id;
    else if (role === APP_ROLE.IT_MANAGER) filters.itManagerScopeUserId = ctx.user.id;
    // ⚠️ 2026-08-13: أُزيل فرع CONSTRUCTION_PROCUREMENT_MANAGER هنا عمدًا —
    // يرى الآن كل البلاغات بلا تضييق بقاعدة البيانات، مطابقًا لتوسيع الرؤية في
    // isTicketVisible. راجع docs/CONSTRUCTION_MANAGER_TICKET_READ_ACCESS.md.
    const rows = await db.getTickets(filters);
    return localizeTicketDisplayRows(rows as any[], (ctx.user.preferredLanguage || "ar") as SupportedLanguage);
  }),

  // صفحات حقيقية لقائمة البلاغات (10 بلاغات/صفحة افتراضياً) — لا تؤثر على list الأصلي
  listPaginated: protectedProcedure.input(z.object({
    status: z.string().optional(),
    priority: z.string().optional(),
    siteId: z.number().optional(),
    sectionId: z.number().optional(),
    assetId: z.number().optional(),
    search: z.string().optional(),
    categoryId: z.number().int().positive().optional(),
    category: z.string().optional(),
    assignedTechnicianId: z.number().optional(),
    assignedToId: z.number().optional(),
    maintenanceResponsibleDepartment: z.enum([
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.GENERAL,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.CONSTRUCTION,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.IT,
    ]).optional(),
    page: z.number().min(1).default(1),
    pageSize: z.number().min(1).max(100).default(10),
    // خيارات "صندوق البلاغات" — اختيارية بالكامل ولا تغيّر سلوك الصفحة الحالية
    quickFilter: z.enum(["all", "critical", "unassigned", "stale", "ready_for_closure"]).optional(),
    sort: z.enum(["important", "newest", "oldest", "updated"]).optional(),
    // صفحة "كل البلاغات" فقط: تجمع البلاغات الفرعية داخل بطاقة البلاغ الرئيسي.
    groupSubTickets: z.boolean().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const role = ctx.user.role;
    const { page = 1, pageSize = 10, quickFilter, sort, groupSubTickets, ...rest } = input || {};
    // ✅ إغلاق فجوة الواجهة/الخادم (نفس قاعدة list)
    if (isRoleDeniedFromTickets(role)) return { items: [], total: 0, page, pageSize, totalPages: 0 } as any;
    let filters: any = { ...rest };
    // قيود الرؤية وحدها تُمرَّر أيضًا لاستعلام أبناء العائلة، حتى لا يؤدي التجميع
    // إلى كشف بلاغ فرعي من جهة/فني خارج نطاق المستخدم.
    const childVisibilityFilters: any = {};
    if (isTicketReporterRole(role)) {
      filters.reportedById = ctx.user.id;
      childVisibilityFilters.reportedById = ctx.user.id;
    } else if (role === APP_ROLE.TECHNICIAN) {
      filters.assignedToId = ctx.user.id;
      childVisibilityFilters.assignedToId = ctx.user.id;
    } else if (role === APP_ROLE.IT_MEMBER) {
      filters.itMemberScopeUserId = ctx.user.id;
      childVisibilityFilters.itMemberScopeUserId = ctx.user.id;
    } else if (role === APP_ROLE.IT_MANAGER) {
      filters.itManagerScopeUserId = ctx.user.id;
      childVisibilityFilters.itManagerScopeUserId = ctx.user.id;
    }
    // ⚠️ 2026-08-13: أُزيل فرع CONSTRUCTION_PROCUREMENT_MANAGER هنا عمدًا —
    // نفس السبب أعلاه في list.
    const result = await db.getTicketsPaginated(filters, page, pageSize, {
      quickFilter: quickFilter === "all" ? undefined : quickFilter,
      sort,
      groupSubTickets,
      childVisibilityFilters,
    });
    return {
      ...result,
      tickets: await localizeTicketDisplayRows(result.tickets as any[], (ctx.user.preferredLanguage || "ar") as SupportedLanguage),
    };
  }),

  // عدادات الفلاتر السريعة لصندوق البلاغات — نفس الفلاتر ونفس نطاق الصلاحيات
  // المستخدم في list/listPaginated حرفيًا (operator ← بلاغاته، technician ← المسند له)
  inboxCounts: protectedProcedure.input(z.object({
    status: z.string().optional(),
    priority: z.string().optional(),
    siteId: z.number().optional(),
    sectionId: z.number().optional(),
    search: z.string().optional(),
    assignedToId: z.number().optional(),
    maintenanceResponsibleDepartment: z.enum([
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.GENERAL,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.CONSTRUCTION,
      MAINTENANCE_RESPONSIBLE_DEPARTMENT.IT,
    ]).optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const role = ctx.user.role;
    // ✅ إغلاق فجوة الواجهة/الخادم (نفس قاعدة list)
    if (isRoleDeniedFromTickets(role)) return { all: 0, critical: 0, unassigned: 0, stale: 0, ready_for_closure: 0 } as any;
    let filters: any = { ...(input || {}) };
    if (isTicketReporterRole(role)) filters.reportedById = ctx.user.id;
    else if (role === APP_ROLE.TECHNICIAN) filters.assignedToId = ctx.user.id;
    else if (role === APP_ROLE.IT_MEMBER) filters.itMemberScopeUserId = ctx.user.id;
    else if (role === APP_ROLE.IT_MANAGER) filters.itManagerScopeUserId = ctx.user.id;
    // ⚠️ 2026-08-13: أُزيل فرع CONSTRUCTION_PROCUREMENT_MANAGER هنا عمدًا —
    // نفس السبب أعلاه في list.
    return db.getTicketsInboxCounts(filters);
  }),

  getById: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ input, ctx }) => {
    const ticket = await db.getTicketById(input.id);
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "البلاغ غير موجود" });
    // القاعدة العامة تطابق القائمة. مدير الإنشاءات والمشتريات يملك استثناء
    // قراءة فقط عندما يكون البلاغ مرتبطًا بطلب شراء.
    await assertTicketReadable(ctx.user, ticket as any);
    const currentUserTaskAssignee = [APP_ROLE.TECHNICIAN, APP_ROLE.IT_MANAGER, APP_ROLE.IT_MEMBER].includes(ctx.user.role as any) && ticket.sourceTaskId
      ? await db.isUserAssignedToTicketTasks(ticket.id, ticket.sourceTaskId, ctx.user.id)
      : false;
    const localizedTicket = await localizeTicketDetail(ticket, (ctx.user.preferredLanguage || "ar") as SupportedLanguage);
    return { ...localizedTicket, currentUserTaskAssignee };
  }),

  executionReferences: protectedProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(async ({ input, ctx }) => {
    const { readTicketExecutionReferences } = await import("../../_core/authz/technician-resources");
    return readTicketExecutionReferences(ctx.user, input.ticketId);
  }),

  /**
   * بنود البلاغ (المهام المتعددة داخله) — قراءة فقط.
   *
   * الخطوة 1 من ميزة "البلاغ متعدد الجهات والمسارات" (2026-08-08).
   * كل بلاغ له بند واحد على الأقل: البلاغات السابقة لهذه الميزة لها بند
   * واحد مُرحَّل تلقائيًا (isLegacySingleItem = 1).
   *
   * الصلاحية: نفس حارس قراءة البلاغ نفسه بالضبط (assertTicketReadable)،
   * فلا يفتح هذا الإجراء أي نطاق رؤية جديد لم يكن متاحًا أصلًا.
   */
  items: protectedProcedure.input(z.object({ ticketId: z.number() })).query(async ({ input, ctx }) => {
    const ticket = await db.getTicketById(input.ticketId);
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "البلاغ غير موجود" });
    await assertTicketReadable(ctx.user, ticket as any);
    return db.getTicketItems(input.ticketId);
  }),

  /**
   * بنود المستخدم الحالي فقط ضمن مجموعة بلاغات — الخطوة 2 من ميزة البلاغ متعدد
   * الجهات (2026-08-08). تُستخدم من شاشات القوائم (بلاغات الإنشاءات مثلًا)
   * لعرض "بطاقة مهمتي" داخل كل بلاغ بدل الحقول العامة للبلاغ. آمنة بذاتها —
   * راجع db.getMyTicketItemsForTickets.
   */
  myItemsForTickets: protectedProcedure.input(z.object({ ticketIds: z.array(z.number()) })).query(async ({ input, ctx }) => {
    if (input.ticketIds.length === 0) return [];
    return db.getMyTicketItemsForTickets(input.ticketIds, ctx.user.id);
  }),

  create: protectedProcedure.input(z.object({
    title: z.string().min(1),
    description: z.string().optional(),
    priority: z.string().default("medium"),
    // categoryId is the new Center Categories source. `category` is accepted only
    // for backward-compatible clients during the transition period.
    categoryId: z.number().int().positive().optional(),
    category: z.string().optional(),
    siteId: z.number().optional(),
    sectionId: z.number().optional(),
    assetId: z.number().optional(),
    locationDetail: z.string().optional(),
    beforePhotoUrl: z.string().optional(),
    attachments: z.array(ticketCreationAttachmentSchema).optional(),
    pmv2TaskItemId: z.number().int().positive().optional(),
    fromIdeaId: z.number().int().positive().optional(),
  })).mutation(async ({ input, ctx }) => {
    if (!input.siteId || !input.sectionId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى اختيار المنطقة والفرع" });
    }
    if (!input.beforePhotoUrl?.trim()) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى إضافة صورة واحدة على الأقل للبلاغ" });
    }

    const { pmv2TaskItemId, fromIdeaId, attachments: initialAttachments = [], ...rawTicketInput } = input;
    if (pmv2TaskItemId) throw new TRPCError({code:"BAD_REQUEST",message:"أُلغيت الصيانة المجدولة؛ أنشئ بلاغًا مستقلًا"});
    const centerCategory = await resolveCenterCategoryForTicket(rawTicketInput.categoryId);
    if (!centerCategory && !rawTicketInput.category) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى اختيار التصنيف" });
    }
    const ticketInput = {
      ...rawTicketInput,
      categoryId: centerCategory?.id ?? null,
      // Never overwrite historical tickets here; this value is only written for the new row.
      category: centerCategory ? legacyCategoryForCenterCategory(centerCategory) : (rawTicketInput.category || "general"),
    };

    // كشف اللغة فقط — الترجمة تحدث في الخلفية
    const detectedLang: SupportedLanguage = await detectLanguage(ticketInput.title).catch(() => "ar" as SupportedLanguage);

    // Category describes the fault. Only triage selects a responsible department.
    const created = await db.withTransaction(async tx => {
      const idea = fromIdeaId ? await prepareIdeaExecution(tx, fromIdeaId, ctx.user, ticketInput, "ticket") : null;
      const atomicTicketNumber = await db.getNextTicketNumber(tx);
      const ticketId = await db.createTicket({
        ...ticketInput, originalLanguage: detectedLang, ticketNumber: atomicTicketNumber,
        reportedById: ctx.user.id, status: "pending_triage", workflowModel: "department_tasks",
      }, tx);
      if (!ticketId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إنشاء البلاغ" });
      await db.createTicketItem({
        ticketId: Number(ticketId), itemNumber: 1, title: ticketInput.title,
        description: ticketInput.description ?? null, descriptionAr: ticketInput.description ?? null,
        assetId: ticketInput.assetId ?? null, status: "pending_triage", isLegacySingleItem: 1, createdById: ctx.user.id,
      }, tx);
      if (idea) await linkCreatedExecution(tx, idea, "ticket", Number(ticketId), ctx.user.id);
      await saveTicketCreationAttachments(tx, Number(ticketId), ctx.user.id, initialAttachments);
      return { id: Number(ticketId), ticketNumber: atomicTicketNumber };
    });
    const { id, ticketNumber } = created;

    // ترجمة في الخلفية — المستخدم لا ينتظر
    const fieldsToQueue = [
      { fieldName: "title", text: input.title },
      ...(input.description ? [{ fieldName: "description", text: input.description }] : []),
    ];
    queueTranslation({
      entityType: "TICKET",
      entityId: id,
      fields: fieldsToQueue,
      sourceLanguage: detectedLang,
      userId: ctx.user.id,
    }).catch(e => console.error("[Ticket] Queue translation failed:", e));

    await db.createAuditLog({ userId: ctx.user.id, action: "create_ticket", entityType: "ticket", entityId: id });
    await db.notifyManagementTicketEvent(id, ctx.user.id, TICKET_CREATED);

    await db.addTicketStatusHistory({ ticketId: id, fromStatus: undefined, toStatus: "pending_triage", changedById: ctx.user.id });

    const supervisors = await db.getUsersByRole("supervisor");
    for (const sup of supervisors) {
      await db.createNotification({ userId: sup.id, title: "بلاغ جديد بانتظار الفرز", message: `البلاغ ${ticketNumber} - ${input.title} بانتظار الفرز والتصنيف`, type: "info", relatedTicketId: id });
    }
    return { id, ticketNumber };
  }),

  update: protectedProcedure.input(z.object({
    id: z.number(),
    title: z.string().optional(),
    description: z.string().optional(),
    priority: z.string().optional(),
    categoryId: z.number().int().positive().nullable().optional(),
    category: z.string().optional(),
    siteId: z.number().optional(),
    locationDetail: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const ticket = await db.getTicketById(input.id);
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "البلاغ غير موجود" });
    // حارس قراءة أولًا لمنع استدعاء update مباشرة على بلاغ خارج نطاق المستخدم.
    await assertTicketReadable(ctx.user, ticket as any);
    // الأدوار الثلاثة المحددة لا تعدّل بلاغًا أنشأه مستخدم آخر.
    // owner/admin فقط لهما تجاوز إداري؛ بقية الأدوار تحتفظ بالسلوك السابق (المنشئ فقط).
    const isCreatorRestrictedManager = (MAINTENANCE_MANAGER_FAMILY as readonly string[]).includes(ctx.user.role);
    const isAdminOverride = [APP_ROLE.OWNER, APP_ROLE.ADMIN].includes(ctx.user.role as any);
    const isReporter = ticket.reportedById === ctx.user.id;
    if (isCreatorRestrictedManager && !isReporter) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك تعديل هذا البلاغ لأنك لست منشئه" });
    }
    if (!isAdminOverride && !isReporter) {
      throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية لتعديل هذا البلاغ" });
    }
    // ✅ البلاغ قابل للتعديل فقط طالما لم يُصنَّف بعد (لا يزال في مرحلة الفرز الأولي pending_triage).
    // بمجرد تصنيفه (انتقاله لأي حالة تالية) يُمنع التعديل نهائياً، بصرف النظر عن الدور.
    if (ticket.status !== "pending_triage") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل البلاغ بعد تصنيفه" });
    }

    const selectedCenterCategory = input.categoryId ? await resolveCenterCategoryForTicket(input.categoryId) : null;
    const currentCenterCategory = ticket.categoryId ? await db.getCenterCategoryById(ticket.categoryId) : null;
    const currentIsIt = currentCenterCategory ? currentCenterCategory.systemKey === "it" : ticket.category === "it";
    const nextIsIt = selectedCenterCategory
      ? selectedCenterCategory.systemKey === "it"
      : (input.category !== undefined ? input.category === "it" : currentIsIt);
    if (currentIsIt !== nextIsIt) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "لا يمكن تغيير مسار البلاغ من/إلى تقنية المعلومات عن طريق تعديل التصنيف. أنشئ البلاغ بالتصنيف الصحيح من البداية.",
      });
    }

    const { id, ...updateDataRaw } = input;
    const updateData: any = { ...updateDataRaw };
    if (selectedCenterCategory) {
      updateData.categoryId = selectedCenterCategory.id;
      updateData.category = legacyCategoryForCenterCategory(selectedCenterCategory);
    } else if (input.categoryId === null) {
      updateData.categoryId = null;
    }
    const oldValues: any = {};
    const newValues: any = {};
    if (input.title && input.title !== ticket.title) { oldValues.title = ticket.title; newValues.title = input.title; }
    if (input.description && input.description !== ticket.description) { oldValues.description = ticket.description; newValues.description = input.description; }
    if (input.priority && input.priority !== ticket.priority) { oldValues.priority = ticket.priority; newValues.priority = input.priority; }
    if (input.categoryId !== undefined && input.categoryId !== ticket.categoryId) {
      oldValues.categoryId = ticket.categoryId;
      newValues.categoryId = input.categoryId;
    } else if (input.category && input.category !== ticket.category) {
      oldValues.category = ticket.category;
      newValues.category = input.category;
    }
    if (input.siteId && input.siteId !== ticket.siteId) { oldValues.siteId = ticket.siteId; newValues.siteId = input.siteId; }
    // تحديث التذكرة فوراً
    await db.updateTicket(id, { ...updateData });

    // إعادة الترجمة في الخلفية إذا تغيرت حقول نصية
    const fieldsToRequeue = [
      ...(input.title && input.title !== ticket.title
        ? [{ fieldName: "title", text: input.title }] : []),
      ...(input.description && input.description !== ticket.description
        ? [{ fieldName: "description", text: input.description }] : []),
    ];
    if (fieldsToRequeue.length > 0) {
      const detectedLang = await detectLanguage(fieldsToRequeue[0].text).catch(() => ticket.originalLanguage as SupportedLanguage);
      queueTranslation({
        entityType: "TICKET",
        entityId: id,
        fields: fieldsToRequeue,
        sourceLanguage: detectedLang,
        userId: ctx.user.id,
      }).catch(e => console.error("[Ticket] Queue translation update failed:", e));
      translationCache.invalidate("TICKET", id);
    }

await db.createAuditLog({ userId: ctx.user.id, action: "update_ticket", entityType: "ticket", entityId: id, oldValues, newValues });
    // Notify managers about ticket edit
    if (Object.keys(newValues).length > 0) {
      const managers = await db.getTicketManagerUsers();
      const changedFields = Object.keys(newValues).join(", ");
      for (const mgr of managers) {
        if (mgr.id !== ctx.user.id) {
          await db.createNotification({ userId: mgr.id, title: `تعديل بلاغ #${ticket.ticketNumber}`, message: `قام ${ctx.user.name} بتعديل البلاغ "${ticket.title}" - الحقول: ${changedFields}`, type: "ticket_updated", relatedTicketId: id });
        }
      }
    }
    return { success: true };
  }),

  delete: ticketProcedure.input(z.object({ id: z.number() })).mutation(async ({ input, ctx }) => {
    const ticket = await db.getTicketById(input.id);
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "البلاغ غير موجود" });
    // Only owner/admin can delete
    if (!["owner", "admin"].includes(ctx.user.role)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية لحذف البلاغات" });
    }
    // لا نسمح بحذف الرأس التنظيمي مع بقاء بلاغات فرعية حيّة؛ وإلا ستتحول
    // الأبناء إلى بلاغات يتيمة ويفقد الفنيون الإضافيون رابط مهمة المصدر.
    if (ticket.workflowModel === "department_tasks") {
      const tasks = await db.getTicketTasks(ticket.id);
      if (tasks.some((task: any) => !!task.convertedTicketId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن حذف البلاغ الرئيسي قبل حذف البلاغات الفرعية المرتبطة به",
        });
      }
    }
    await db.withTransaction(tx => assertNotTrackedIdeaSource(tx, "ticket", input.id));
    await db.deleteTicket(input.id);
    await db.createAuditLog({ userId: ctx.user.id, action: "delete_ticket", entityType: "ticket", entityId: input.id, oldValues: { ticketNumber: ticket.ticketNumber, title: ticket.title, status: ticket.status } });
    // Notify managers about ticket deletion
    const managers = await db.getTicketManagerUsers();
    for (const mgr of managers) {
      if (mgr.id !== ctx.user.id) {
        await db.createNotification({ userId: mgr.id, title: `حذف بلاغ #${ticket.ticketNumber}`, message: `قام ${ctx.user.name} بحذف البلاغ "${ticket.title}"`, type: "ticket_deleted", relatedTicketId: input.id });
      }
    }
    return { success: true };
  }),

  history: protectedProcedure.input(z.object({ ticketId: z.number() })).query(async ({ input, ctx }) => {
    const ticket = await db.getTicketById(input.ticketId);
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "البلاغ غير موجود" });
    await assertTicketReadable(ctx.user, ticket as any);
    const rows = await db.getTicketHistory(input.ticketId);
    queueTicketHistoryTranslations(rows as any[], ctx.user.id);
    return rows;
  }),

  createTicket: protectedProcedure.input(z.object({
    title: z.string(),
    description: z.string().optional(),
    priority: z.enum(["low", "medium", "high", "critical"]),
    categoryId: z.number().int().positive().optional(),
    category: z.enum(["electrical", "plumbing", "hvac", "structural", "mechanical", "general", "safety", "cleaning", "it"]).optional(),
    siteId: z.number().optional(),
    assetId: z.number().optional(),
    locationDetail: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const ticketNumber = `TK-${Date.now()}`;
    const centerCategory = await resolveCenterCategoryForTicket(input.categoryId);
    if (!centerCategory && !input.category) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى اختيار التصنيف" });
    }
    const normalizedInput = {
      ...input,
      categoryId: centerCategory?.id ?? null,
      category: centerCategory ? legacyCategoryForCenterCategory(centerCategory) : (input.category || "general"),
    };
    const ticket = await db.createTicket({
      ticketNumber,
      title: normalizedInput.title,
      description: normalizedInput.description,
      priority: normalizedInput.priority as any,
      categoryId: normalizedInput.categoryId,
      category: normalizedInput.category as any,
      siteId: normalizedInput.siteId,
      assetId: normalizedInput.assetId,
      locationDetail: normalizedInput.locationDetail,
      reportedById: ctx.user.id,
      status: "pending_triage",
      workflowModel: "department_tasks",
    });
    if (!ticket) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const ticketId = typeof ticket === 'number' ? ticket : (ticket as any).id;
    await db.createTicketItem({
      ticketId, itemNumber: 1, title: input.title, description: input.description ?? null,
      descriptionAr: input.description ?? null, assetId: input.assetId ?? null,
      status: "pending_triage", isLegacySingleItem: 1, createdById: ctx.user.id,
    });
    await db.addTicketStatusHistory({ ticketId, fromStatus: "new", toStatus: "pending_triage", changedById: ctx.user.id });
    await db.createAuditLog({ userId: ctx.user.id, action: "create_ticket", entityType: "ticket", entityId: ticketId });
    await db.notifyManagementTicketEvent(ticketId, ctx.user.id, TICKET_CREATED);
    return ticket;
  }),

});
