export type UsageLanguage = "ar" | "en" | "ur";
export const usageLanguage = (value: string): UsageLanguage => value === "ar" || value === "ur" ? value : "en";
const ar = {
  title: "متابعة استخدام النظام", users: "متابعة المستخدمين", timeline: "سجل الاستخدام", day: "تاريخ المتابعة", search: "البحث", searchPlaceholder: "ابحث باسم المستخدم أو الحساب أو الصفحة أو المرجع", allUsers: "جميع المستخدمين", firstLogin: "أول دخول", firstActivity: "أول استخدام فعلي", lastAction: "آخر إجراء مسجل", lastAt: "وقت آخر استخدام", elapsed: "منذ آخر استخدام", user: "المستخدم", username: "اسم الحساب", role: "الدور", status: "المتابعة", number: "م", at: "التاريخ والوقت", page: "الصفحة", action: "الإجراء", reference: "المرجع", source: "مصدر السجل", result: "النتيجة", clientSource: "تفاعل من الواجهة", serverSource: "إجراء مثبت بالخادم", succeeded: "نجح", failed: "لم ينجح", notCompleted: "لم يكتمل الإجراء", noResult: "—", recent: "نشاط خلال آخر 5 دقائق", notRecent: "لا يوجد نشاط حديث", notLoggedIn: "لا يوجد دخول مسجل لهذه الفترة", noActivity: "دخل دون استخدام مسجل", empty: "لا توجد نتائج مطابقة", loading: "جارٍ تحميل المتابعة…", error: "تعذر تحميل متابعة الاستخدام. يرجى المحاولة مجددًا.", retry: "إعادة المحاولة", previous: "السابق", next: "التالي", denied: "هذه الصفحة متاحة لمدير النظام والمالك فقط", setup: "متابعة استخدام النظام غير مفعلة حاليًا. ستظهر البيانات بعد تفعيل الخدمة.", window: "تبدأ فترة المتابعة الساعة 3 فجرًا وتنتهي الساعة 3 فجر اليوم التالي.", hint: "الأخضر يعني نشاطًا مسجلًا خلال آخر 5 دقائق. بقاء الصفحة مفتوحة والتحديث التلقائي لا يُحسبان استخدامًا فعليًا.", filterUser: "عرض سجل هذا المستخدم", clearUser: "عرض جميع المستخدمين", disabledUser: "حساب غير نشط", justNow: "الآن", minute: "دقيقة", hour: "ساعة", days: "يوم", openPage: "فتح الصفحة", openDialog: "فتح نافذة", searchAction: "استخدام البحث", filterAction: "تغيير فلتر أو اختيار", buttonAction: "ضغط على زر", systemPage: "صفحة في النظام", systemAction: "إجراء في النظام", login: "تسجيل الدخول", logout: "تسجيل الخروج", details: "عرض التفاصيل", create: "إضافة", update: "تعديل وحفظ", approve: "اعتماد", reject: "رفض", confirm: "تأكيد", cancel: "إلغاء", remove: "حذف", download: "استعراض أو تنزيل مستند", issue: "صرف", receive: "استلام", assign: "إسناد", start: "بدء التنفيذ", submit: "إرسال", pageCount: "الصفحة", total: "إجمالي النتائج",
};
type Copy = typeof ar;
const en: Copy = {
  title: "System usage monitoring", users: "User monitoring", timeline: "Usage log", day: "Monitoring date", search: "Search", searchPlaceholder: "Search user, account, page or reference", allUsers: "All users", firstLogin: "First login", firstActivity: "First actual use", lastAction: "Last recorded action", lastAt: "Last activity time", elapsed: "Since last activity", user: "User", username: "Account", role: "Role", status: "Activity", number: "No.", at: "Date and time", page: "Page", action: "Action", reference: "Reference", source: "Record source", result: "Result", clientSource: "Interface interaction", serverSource: "Server-verified action", succeeded: "Succeeded", failed: "Did not succeed", notCompleted: "Action not completed", noResult: "—", recent: "Activity in the last 5 minutes", notRecent: "No recent activity", notLoggedIn: "No sign-in recorded in this period", noActivity: "Logged in without recorded use", empty: "No matching results", loading: "Loading activity…", error: "Usage monitoring could not be loaded. Please try again.", retry: "Try again", previous: "Previous", next: "Next", denied: "Only system administrators and owners can access this page", setup: "System usage monitoring is not currently enabled. Records will appear once the service is enabled.", window: "The monitoring period runs from 3:00 AM to 3:00 AM the following day.", hint: "Green means a recorded activity within the last 5 minutes. Leaving a page open and automatic refreshes do not count as actual use.", filterUser: "View this user's log", clearUser: "Show all users", disabledUser: "Inactive account", justNow: "Just now", minute: "min", hour: "hr", days: "day", openPage: "Opened page", openDialog: "Opened dialog", searchAction: "Used search", filterAction: "Changed a filter or selection", buttonAction: "Pressed a button", systemPage: "System page", systemAction: "System action", login: "Logged in", logout: "Logged out", details: "Viewed details", create: "Added", update: "Edited and saved", approve: "Approved", reject: "Rejected", confirm: "Confirmed", cancel: "Cancelled", remove: "Deleted", download: "Viewed or downloaded a document", issue: "Issued stock", receive: "Received", assign: "Assigned", start: "Started work", submit: "Submitted", pageCount: "Page", total: "Total results",
};
const ur: Copy = {
  title: "نظام کے استعمال کی نگرانی", users: "صارفین کی نگرانی", timeline: "استعمال کا ریکارڈ", day: "نگرانی کی تاریخ", search: "تلاش", searchPlaceholder: "صارف، اکاؤنٹ، صفحہ یا حوالہ تلاش کریں", allUsers: "تمام صارفین", firstLogin: "پہلا لاگ ان", firstActivity: "پہلا حقیقی استعمال", lastAction: "آخری درج شدہ کارروائی", lastAt: "آخری سرگرمی کا وقت", elapsed: "آخری سرگرمی کے بعد", user: "صارف", username: "اکاؤنٹ", role: "کردار", status: "سرگرمی", number: "نمبر", at: "تاریخ اور وقت", page: "صفحہ", action: "کارروائی", reference: "حوالہ", source: "ریکارڈ کا ذریعہ", result: "نتیجہ", clientSource: "انٹرفیس کا تعامل", serverSource: "سرور سے تصدیق شدہ کارروائی", succeeded: "کامیاب", failed: "کامیاب نہیں ہوا", notCompleted: "کارروائی مکمل نہیں ہوئی", noResult: "—", recent: "گزشتہ 5 منٹ میں سرگرمی", notRecent: "حالیہ سرگرمی موجود نہیں", notLoggedIn: "اس مدت میں لاگ ان کا ریکارڈ نہیں ہے", noActivity: "لاگ ان کیا مگر استعمال درج نہیں", empty: "کوئی مماثل نتیجہ نہیں", loading: "نگرانی لوڈ ہو رہی ہے…", error: "استعمال کی نگرانی لوڈ نہیں ہو سکی۔ دوبارہ کوشش کریں۔", retry: "دوبارہ کوشش", previous: "پچھلا", next: "اگلا", denied: "یہ صفحہ صرف نظام کے منتظم اور مالک کے لیے ہے", setup: "نظام کے استعمال کی نگرانی فی الحال فعال نہیں۔ خدمت فعال ہونے پر ریکارڈ ظاہر ہوگا۔", window: "نگرانی کی مدت صبح 3 بجے سے اگلے دن صبح 3 بجے تک ہے۔", hint: "سبز رنگ گزشتہ 5 منٹ میں درج سرگرمی ظاہر کرتا ہے۔ صفحہ کھلا رکھنا اور خودکار تازہ کاری حقیقی استعمال نہیں ہیں۔", filterUser: "اس صارف کا ریکارڈ دیکھیں", clearUser: "تمام صارفین دکھائیں", disabledUser: "غیر فعال اکاؤنٹ", justNow: "ابھی", minute: "منٹ", hour: "گھنٹے", days: "دن", openPage: "صفحہ کھولا", openDialog: "ونڈو کھولی", searchAction: "تلاش استعمال کی", filterAction: "فلٹر یا انتخاب بدلا", buttonAction: "بٹن دبایا", systemPage: "نظام کا صفحہ", systemAction: "نظام کی کارروائی", login: "لاگ ان", logout: "لاگ آؤٹ", details: "تفصیلات دیکھیں", create: "شامل کیا", update: "ترمیم اور محفوظ کیا", approve: "منظور کیا", reject: "رد کیا", confirm: "تصدیق کی", cancel: "منسوخ کیا", remove: "حذف کیا", download: "دستاویز دیکھی یا ڈاؤن لوڈ کی", issue: "سامان جاری کیا", receive: "وصول کیا", assign: "تفویض کیا", start: "کام شروع کیا", submit: "ارسال کیا", pageCount: "صفحہ", total: "کل نتائج",
};
export const systemUsageCopy = (language: string): Copy => ({ ar, en, ur })[usageLanguage(language)];
const screens: Array<[RegExp, [string, string, string]]> = [
  [/^\/$/, ["لوحة التحكم الرئيسية", "Home dashboard", "مرکزی ڈیش بورڈ"]],
  [/^\/system-usage(?:\/|$)/, ["متابعة استخدام النظام", "System usage monitoring", "نظام کے استعمال کی نگرانی"]],
  [/^\/your-work(?:\/|$)/, ["أعمالك", "Your work", "آپ کے کام"]],
  [/^\/tickets\/new$/, ["إنشاء بلاغ", "Create maintenance report", "مرمت کی رپورٹ بنائیں"]],
  [/^\/tickets\/inbox$/, ["صندوق البلاغات", "Maintenance inbox", "مرمت کا ان باکس"]],
  [/^\/tickets(?:\/|$)/, ["البلاغات", "Maintenance reports", "مرمت کی رپورٹس"]],
  [/^\/maintenance-team-tickets(?:\/|$)/, ["تذاكر الصيانة", "Maintenance tickets", "مرمت کے ٹکٹ"]],
  [/^\/maintenance-teams(?:\/|$)/, ["فرق الصيانة", "Maintenance teams", "مرمت کی ٹیمیں"]],
  [/^\/scheduled-maintenance\/warehouse-requests(?:\/|$)/, ["طلبات المواد", "Material requests", "مواد کی درخواستیں"]],
  [/^\/scheduled-maintenance\/my-tasks(?:\/|$)/, ["مهامي", "My tasks", "میرے کام"]],
  [/^\/scheduled-maintenance\/reports(?:\/|$)/, ["تقارير الصيانة المجدولة", "Scheduled maintenance reports", "طے شدہ مرمت کی رپورٹس"]],
  [/^\/scheduled-maintenance(?:\/|$)/, ["الصيانة المجدولة", "Scheduled maintenance", "طے شدہ مرمت"]],
  [/^\/purchase-orders\/(?:new|edit-draft)(?:\/|$)/, ["إعداد طلب شراء", "Prepare purchase request", "خریداری کی درخواست تیار کریں"]],
  [/^\/purchase-orders(?:\/|$)/, ["طلبات الشراء", "Purchase requests", "خریداری کی درخواستیں"]],
  [/^\/purchase-packages(?:\/|$)/, ["دفعات الشراء", "Purchase batches", "خریداری کے بیچ"]],
  [/^\/delegate-pricing-bundles(?:\/|$)/, ["حزم التسعير", "Pricing bundles", "قیمتوں کے بنڈل"]],
  [/^\/purchase-cycle(?:\/|$)/, ["دورة الشراء", "Purchase cycle", "خریداری کا دور"]],
  [/^\/external-maintenance(?:\/|$)/, ["الصيانة الخارجية", "External maintenance", "بیرونی مرمت"]],
  [/^\/operational-issues(?:\/|$)/, ["الصرف التشغيلي", "Operational stock issues", "عملی سامان کا اجرا"]],
  [/^\/returns-center(?:\/|$)/, ["مركز المرتجعات", "Returns center", "واپسی کا مرکز"]],
  [/^\/warehouse-returns-followup(?:\/|$)/, ["متابعة المرتجعات", "Returns follow-up", "واپسی کی نگرانی"]],
  [/^\/warehouse\/(?:receive|receive-v2)/, ["استلام المستودع", "Warehouse receipt", "گودام کی وصولی"]],
  [/^\/warehouse\/return/, ["مرتجعات المستودع", "Warehouse returns", "گودام کی واپسی"]],
  [/^\/warehouse\/transfer/, ["تحويل المخزون", "Stock transfers", "سامان کی منتقلی"]],
  [/^\/warehouse\/issue/, ["سندات التسليم", "Delivery documents", "حوالگی کی دستاویزات"]],
  [/^\/inventory-operations(?:\/|$)/, ["عمليات المخزون", "Inventory operations", "اسٹاک کی کارروائیاں"]],
  [/^\/inventory-settlement-review(?:\/|$)/, ["مراجعة التسويات", "Settlement review", "تصفیوں کا جائزہ"]],
  [/^\/inventory(?:\/|$)/, ["المستودع", "Inventory", "گودام"]],
  [/^\/warehouses(?:\/|$)/, ["المخازن", "Warehouses", "گودام"]],
  [/^\/catalog(?:\/|$)/, ["الكتالوج", "Catalog", "کیٹلاگ"]],
  [/^\/documents(?:\/|$)/, ["مركز المستندات", "Document center", "دستاویزات کا مرکز"]],
  [/^\/achievement(?:\/|$)/, ["وحدة الإنجاز", "Achievement", "تکمیل کی نگرانی"]],
  [/^\/my-items(?:\/|$)/, ["عهدتي", "My issued items", "میرے سپرد سامان"]],
  [/^\/item-tracker(?:\/|$)/, ["تتبع الصنف", "Item tracking", "سامان کی نگرانی"]],
  [/^\/assets|^\/asset\//, ["الأصول", "Assets", "اثاثے"]],
  [/^\/gate-security(?:\/|$)/, ["الحراسة", "Gate security", "حفاظت"]],
  [/^\/triage(?:\/|$)/, ["الفرز والتصنيف", "Triage and classification", "جانچ اور درجہ بندی"]],
  [/^\/improvement-ideas(?:\/|$)/, ["مركز التحسين والتطوير", "Improvement center", "بہتری کا مرکز"]],
  [/^\/users(?:\/|$)/, ["المستخدمون", "Users", "صارفین"]],
  [/^\/sites(?:\/|$)/, ["المناطق", "Regions", "علاقے"]],
  [/^\/sections(?:\/|$)/, ["الفروع", "Branches", "شاخیں"]],
  [/^\/technicians(?:\/|$)/, ["الفنيون", "Technicians", "ٹیکنیشن"]],
  [/^\/notifications(?:\/|$)/, ["الإشعارات", "Notifications", "اطلاعات"]],
  [/^\/audit-log(?:\/|$)/, ["سجل التدقيق", "Audit log", "آڈٹ لاگ"]],
  [/^\/translation-monitor(?:\/|$)/, ["مراقبة الترجمة", "Translation monitor", "ترجمے کی نگرانی"]],
  [/^\/backup(?:\/|$)/, ["النسخ الاحتياطي", "Backups", "بیک اپ"]],
  [/^\/construction(?:\/|$)/, ["الإنشاءات والمشاريع", "Construction and projects", "تعمیرات اور منصوبے"]],
  [/^\/reports|^\/inspection-dashboard/, ["التقارير", "Reports", "رپورٹس"]],
  [/^\/preventive(?:\/|$)/, ["الصيانة الوقائية", "Preventive maintenance", "احتیاطی مرمت"]],
];
export function systemUsagePageLabel(path: string | null | undefined, language: string): string {
  const value = (path || "").split(/[?#]/, 1)[0];
  const labels = screens.find(([pattern]) => pattern.test(value))?.[1];
  return labels?.[usageLanguage(language) === "ar" ? 0 : usageLanguage(language) === "en" ? 1 : 2] || systemUsageCopy(language).systemPage;
}
export function systemUsageActionLabel(event: { kind: string; title?: string | null; rpcPath?: string | null }, language: string): string {
  const c = systemUsageCopy(language);
  if (event.kind === "login") return c.login;
  if (event.kind === "logout") return c.logout;
  if (event.kind === "page") return c.openPage;
  if (event.kind === "dialog") return `${c.openDialog}${event.title ? `: ${event.title}` : ""}`;
  if (event.kind === "interaction") return event.title || c.buttonAction;
  const method = (event.rpcPath || "").split(".").at(-1)?.toLowerCase() || "";
  const actions: Array<[RegExp, string]> = [[/pdf|export|download|print/, c.download], [/delete|remove/, c.remove], [/reject/, c.reject], [/cancel/, c.cancel], [/approve|accept/, c.approve], [/confirm/, c.confirm], [/receive/, c.receive], [/issue|deliver/, c.issue], [/assign|reassign/, c.assign], [/create|add/, c.create], [/update|save|edit/, c.update], [/start|resume/, c.start], [/submit|send/, c.submit], [/get|read|list|detail/, c.details]];
  return actions.find(([pattern]) => pattern.test(method))?.[1] || c.systemAction;
}
export function systemUsageDate(value?: string | number | Date | null): string {
  if (value == null) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}-${parts.hour}:${parts.minute}`;
}
export function systemUsageElapsed(value: string | number | null | undefined, now: number, language: string): string {
  if (value == null) return "—";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "—";
  const c = systemUsageCopy(language), minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (!minutes) return c.justNow;
  if (minutes < 60) return `${minutes} ${c.minute}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ${c.hour}${minutes % 60 ? ` ${minutes % 60} ${c.minute}` : ""}`;
  return `${Math.floor(minutes / 1440)} ${c.days}`;
}

/** A canonical RPC namespace is metadata; technical method names are never shown. */
export function systemUsageEventPageLabel(event: { path?: string | null; rpcPath?: string | null; kind?: string; title?: string | null }, language: string): string {
  if (event.path && screens.some(([pattern]) => pattern.test(event.path!.split(/[?#]/, 1)[0]))) return systemUsagePageLabel(event.path, language);
  if (event.kind === "page" && event.title) return event.title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const module = event.rpcPath?.split(".")[0] || "";
  const modulePages: Record<string, string> = { tickets: "/tickets", ticketTeamExecution: "/maintenance-team-tickets", maintenanceTeams: "/maintenance-teams", purchaseOrders: "/purchase-orders", purchasePackages: "/purchase-packages", delegatePricingBundles: "/delegate-pricing-bundles", operationalIssues: "/operational-issues", externalMaintenance: "/external-maintenance", pmv2: "/scheduled-maintenance", catalog: "/catalog", users: "/users", sites: "/sites", sections: "/sections", assets: "/assets", inventory: "/inventory", warehouse: "/inventory", returns: "/returns-center", supplierReturns: "/returns-center", attachments: "/documents", documents: "/documents", audit: "/audit-log", systemUsage: "/system-usage", improvementIdeas: "/improvement-ideas" };
  return systemUsagePageLabel(modulePages[module] || event.path, language);
}
