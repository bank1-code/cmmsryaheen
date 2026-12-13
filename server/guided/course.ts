export const roles = {
  admin: "مدير النظام",
  purchase_manager: "مدير فرع",
  maintenance_manager: "مدير الصيانة العامة",
  technician: "فني",
  warehouse: "المستودع",
  delegate_manager: "مندوب المشتريات",
  accountant: "الحسابات",
  senior_management: "الإدارة العليا",
  gate_security: "حارس البوابة",
  it_manager: "مدير تقنية المعلومات",
  it_member: "عضو تقنية المعلومات",
};
export type Role = keyof typeof roles;
export const phases = [
  "تهيئة النظام",
  "إصلاح داخلي بلا مواد",
  "شراء مواد وصرفها وإرجاع الفائض",
  "إصلاح خارجي",
  "تقنية المعلومات",
  "الجرد والتسوية والتقارير",
];
export const cases = ["A", "B", "C", "IT"] as const;
export type Scenario = (typeof cases)[number];
export const examples = {
  A: "عطل في جهاز التشغيل",
  B: "تغيير حلقات تثبيت",
  C: "إصلاح المحرك لدى ورشة",
  IT: "انقطاع اتصال الشبكة",
};
export type Step = {
  role: Role;
  title: string;
  body: string;
  path: string;
  focus: string;
  userId?: number;
};
const manager = "maintenance_manager",
  tech = "technician",
  store = "warehouse",
  delegate = "delegate_manager";
export function step(
  role: Role,
  title: string,
  body: string,
  path: string,
  focus = "",
  userId?: number
): Step {
  if (role === "technician" && path.startsWith("/tickets/")) {
    focus = "assigned-" + path.split("/").pop();
    path = "/maintenance-team-tickets";
    body = "افتح التنفيذ الحالي للبلاغ المسند. " + body;
  }
  return { role, title, body, path, focus, userId };
}
export type Row = Record<string, any>;
export type Query = (q: string, params?: any[]) => Promise<Row | undefined>;
export async function setup(get: Query, ids: Row, required: Role[]) {
  const basic = (title: string, body: string, path: string) =>
    step("admin", title, body, path, "add");
  const site = await get(
    "SELECT id,name FROM sites WHERE isActive=1 ORDER BY id LIMIT 1"
  );
  if (!site)
    return basic(
      "أضف منطقة",
      "اضغط إضافة منطقة. اكتب «الرياض» في الاسم لتجميع فروع المدينة، ثم احفظ. العنوان والوصف اختياريان.",
      "/sites"
    );
  const branch = await get(
    "SELECT id,name FROM sections WHERE siteId=? AND isActive=1 ORDER BY id LIMIT 1",
    [site.id]
  );
  if (!branch)
    return basic(
      "أنشئ فرعًا",
      "أضف «فرع التدريب» واختر منطقة «" +
        site.name +
        "». يحدد هذا الربط نطاق بلاغات مدير الفرع.",
      "/sections"
    );
  const category = await get(
    "SELECT id,name FROM asset_categories ORDER BY id LIMIT 1"
  );
  if (!category)
    return basic(
      "صنّف الأجهزة",
      "أضف فئة «أجهزة تشغيل» لتجميع الأصول المتشابهة. هذه الفئة مستقلة عن تصنيف البلاغ.",
      "/asset-categories"
    );
  const asset = await get(
    "SELECT id,name FROM assets WHERE siteId=? AND sectionId=? AND categoryId=? ORDER BY id LIMIT 1",
    [site.id, branch.id, category.id]
  );
  if (!asset)
    return basic(
      "سجّل أصلًا في الفرع",
      "أضف «جهاز تشغيل 01» برقم TR-01 إن طُلب. اختر " +
        category.name +
        " ثم " +
        site.name +
        " ← " +
        branch.name +
        ". أدخل «قاعة التشغيل» لتحديد مكانه.",
      "/assets"
    );
  const center = await get(
    "SELECT id,name FROM center_categories WHERE isActive=1 AND systemKey IS NULL ORDER BY id LIMIT 1"
  );
  if (!center)
    return basic(
      "أنشئ تصنيف البلاغ",
      "أضف «صيانة أجهزة» لتوجيه الأعطال العامة إلى الفرز. تصنيف تقنية المعلومات مهيأ مسبقًا لمساره الخاص.",
      "/center-categories"
    );
  const itCategory = await get(
    "SELECT id FROM center_categories WHERE systemKey='it' AND isActive=1 LIMIT 1"
  );
  ids.itCategory = itCategory?.id;
  const warehouse = await get(
    "SELECT id FROM warehouses WHERE type='main' AND isActive=1 LIMIT 1"
  );
  if (!warehouse)
    return step(
      "admin",
      "هيئ المستودع العام",
      "اضغط «تهيئة المستودع العام» لإنشاء وجهة الاستلام والصرف. لا تضف رصيدًا افتتاحيًا.",
      "/warehouses",
      "تهيئة المستودع العام"
    );
  Object.assign(ids, {
    site: site.id,
    branch: branch.id,
    asset: asset.id,
    center: center.id,
    warehouse: warehouse.id,
    place: [site.name, branch.name, asset.name],
    category: center.name,
  });
  for (const role of required) {
    const account = await get(
      "SELECT u.id FROM users u " +
        (role === "purchase_manager"
          ? "JOIN user_branch_assignments a ON a.userId=u.id AND a.branchId=? "
          : "") +
        "WHERE u.role=? AND u.isActive=1 AND u.passwordHash IS NOT NULL ORDER BY u.id LIMIT 1",
      role === "purchase_manager" ? [branch.id, role] : [role]
    );
    if (!account)
      return basic(
        "أضف حساب " + roles[role],
        "الاسم المقترح «" +
          roles[role] +
          " التدريب». استخدم اسم دخول مثل demo" +
          (Object.keys(roles).indexOf(role) + 1) +
          " وكلمة مرور جديدة تحتفظ بها. اختر دور «" +
          roles[role] +
          "»" +
          (role === "purchase_manager"
            ? " وحدد «" + branch.name + "» فقط"
            : "") +
          " ثم احفظ. سيستخدم المتدرب صلاحيات هذا الحساب عند التبديل.",
        "/users"
      );
    ids[role] = account.id;
  }
}

export function purchase(p: Row | undefined, external = false): Step {
  const orders = "/purchase-orders",
    bundles = "/delegate-pricing-bundles",
    outside = "/external-maintenance";
  if (!p)
    return external
      ? step(
          delegate,
          "سجل بيانات الورشة",
          "افتح الأصل الخارج، أدخل ورشة تدريب ورقمًا تجريبيًا وموعد العودة. أنشئ طلب الإصلاح من نفس المعاملة.",
          outside,
          "ورشة"
        )
      : step(
          store,
          "أنشئ شراءً من الاحتياج",
          "افتح طلب الفني واختر شراء من الاحتياج نفسه. اطلب ٣ قطع للفني وقطعتين للمخزون. أرفق صورة تدريبية واحفظ الطلب.",
          "/warehouse/requests",
          "شراء"
        );
  const path = orders + "/" + p.po;
  const ref = p.poNumber + " • ";
  if (
    p.status === "draft" ||
    p.status === "revision_needed" ||
    p.itemStatus === "needs_item_revision"
  )
    return step(
      external ? delegate : store,
      "أرسل الطلب للمراجعة",
      ref + "أكمل بيانات الصنف وعدّل أي ملاحظات إعادة ثم أرسل الطلب.",
      path,
      "إرسال"
    );
  if (
    !p.delegateId ||
    p.itemStatus === "pending_review" ||
    p.status === "pending_review"
  )
    return step(
      manager,
      "راجع طلب الشراء",
      ref +
        "راجع الكمية والوحدة، ثم أسند الصنف لمندوب المشتريات وأتم المراجعة.",
      path,
      "مراجعة"
    );
  if (!p.sentAt || !p.bundleId)
    return step(
      delegate,
      "سعّر وأرسل الحزمة",
      ref +
        "أدخل " +
        (external ? "٢٠ ريالًا لخدمة الإصلاح" : "٢ ريال للوحدة") +
        " واحفظ التسعير. افتح حزمة المندوب وأرسلها للحسابات.",
      p.itemStatus === "estimated" ? bundles : path,
      "تسعير",
      p.delegateId
    );
  if (!p.accountingApprovedById)
    return step(
      "accountant",
      "راجع الحزمة محاسبيًا",
      ref +
        "افتح " +
        p.bundleNumber +
        " وطابق السعر والكمية وأدخل رصيد العهدة التجريبي ثم اعتمد.",
      bundles,
      "اعتماد"
    );
  if (!p.managementApprovedById)
    return step(
      "senior_management",
      "اعتمد الحزمة",
      ref +
        "راجع إجمالي " +
        p.bundleNumber +
        " بعد الحسابات واعتمدها. لا تنفذ أي تحويل مالي حقيقي.",
      bundles,
      "اعتماد"
    );
  if (!p.purchasedAt)
    return step(
      delegate,
      "أكد الشراء بالصور",
      ref +
        "سجّل المورد والفاتورة التجريبيين والتكلفة الفعلية. انتظر اكتمال رفع صورة الصنف وصورة الفاتورة ثم أكّد.",
      path,
      "تأكيد",
      p.delegateId
    );
  if (!external && p.itemStatus === "purchased")
    return step(
      store,
      "أكد توريد الشراء",
      ref +
        "من دورة الشراء، افتح الأصناف المشتراة، وثق صورة التوريد والكمية ورقم الفاتورة ثم أكد وصولها للمستودع.",
      "/purchase-cycle",
      "توريد"
    );
  return external
    ? step(
        delegate,
        "جهّز إعادة الأصل",
        ref + "أكد جاهزية الإرجاع بعد إتمام الشراء المرتبط بالورشة.",
        outside,
        "العودة",
        p.delegateId
      )
    : step(
        store,
        "استلم الفاتورة",
        ref +
          "افتح الاستلام واختر الصنف المشترى. أدخل ٥ قطع، معامل التحويل ١، سعر ٢، وضريبة ٠٪ في الفاتورة والسطر. طابق الإجمالي ١٠ ثم اعتمد.",
        "/warehouse/receive-v2?poId=" +
          p.po +
          "&invoiceNumber=" +
          encodeURIComponent(p.supplierInvoiceNumber || ""),
        "استلام"
      );
}

export function externalJob(job: Row, child: string): Step | undefined {
  const path = "/external-maintenance",
    gate = "/gate-security";
  switch (job.status) {
    case "waiting_warehouse_preparation":
      return step(
        store,
        "جهز خروج الأصل",
        "وثّق حالة الجهاز وصورته واختر المندوب. احفظ سند الخروج.",
        path,
        "تجهيز"
      );
    case "waiting_delegate_receipt":
      return step(
        delegate,
        "استلم الأصل من المستودع",
        "طابق صورة الجهاز وسند الخروج واقبل الاستلام لتسليمه للورشة.",
        path,
        "استلام",
        job.delegateId
      );
    case "waiting_gate_exit":
      return step(
        "gate_security",
        "اعتمد الخروج",
        "طابق السند وسجّل اسم الناقل التجريبي ثم اعتمد الخروج.",
        gate,
        "خروج"
      );
    case "waiting_gate_entry":
      return step(
        "gate_security",
        "اعتمد الدخول",
        "طابق الجهاز العائد مع وثيقة الخروج وسجل اسم المعيد ثم أكّد الدخول.",
        gate,
        "دخول"
      );
    case "waiting_warehouse_receipt":
      return step(
        store,
        "استلم الجهاز العائد",
        "أرفق صورة بعد الإصلاح وتقرير الورشة وسجّل حالة الجهاز ثم احفظ.",
        path,
        "استلام"
      );
    case "waiting_technician_handover":
      return step(
        store,
        "سلّم الجهاز للفني",
        "اختر الفني المسند إليه البلاغ وحرّر سند التسليم.",
        path,
        "تسليم"
      );
    case "delivered_for_reinstall":
      return step(
        tech,
        "ابدأ إعادة التركيب",
        "راجع سند الاستلام واضغط بدء إعادة التركيب.",
        child,
        "بدء",
        job.assignedTechnicianId
      );
    case "reinstall_in_progress":
      return step(
        tech,
        "سجّل نتيجة التركيب",
        "اختبر التشغيل وسجّل النتيجة وأرفق صورة ثم أنهِ التركيب.",
        child,
        "إنهاء",
        job.assignedTechnicianId
      );
  }
}

const orderQuery = `SELECT p.id po,p.poNumber,p.status,i.id,i.delegateId,i.status itemStatus,i.supplierInvoiceNumber,i.purchasedAt,i.receivedAt,
 b.id bundleId,b.bundleNumber,b.sentAt,a.accountingApprovedById,a.managementApprovedById
 FROM purchase_orders p JOIN purchase_order_items i ON p.id=i.purchaseOrderId
 LEFT JOIN delegate_pricing_bundle_items l ON l.purchaseOrderItemId=i.id AND l.removedAt IS NULL
 LEFT JOIN delegate_pricing_bundles b ON b.id=l.bundleId
 LEFT JOIN delegate_pricing_bundle_approvals a ON a.bundleId=b.id WHERE `;

export async function materials(
  get: Query,
  t: Row,
  ids: Row
): Promise<Step | undefined> {
  const work = "/tickets/" + t.child,
    queue = "/warehouse/requests?source=tickets&ticketId=" + t.child;
  const m = await get(
    `SELECT e.id,e.stage,e.outcome,n.id need,s.sourceId,d.id delivery,d.lotId,d.usedQuantity,d.returnedQuantity,d.issuedQuantity,r.id returned,
 (SELECT kind FROM ticket_material_actions WHERE assignmentId=e.id ORDER BY id DESC LIMIT 1) actionKind
 FROM ticket_material_executions e
 LEFT JOIN ticket_material_needs n ON n.assignmentId=e.id AND n.materialRound=e.materialRound
 LEFT JOIN ticket_material_supply_links s ON s.needId=n.id AND s.sourceKind='purchase' AND s.status<>'cancelled'
 LEFT JOIN ticket_material_delivery_links d ON d.needId=n.id
 LEFT JOIN ticket_material_return_links r ON r.deliveryLinkId=d.id
 WHERE e.ticketId=? ORDER BY e.id DESC,n.id,d.id LIMIT 1`,
    [t.child]
  );
  if (!m?.need)
    return step(
      tech,
      "اطلب مواد الإصلاح",
      "افتح البلاغ المسند وابدأ العمل. اختر احتياج مواد، ثم اكتب «حلقات تثبيت " +
        ids.code +
        "» بوحدة قطعة وعدد ٣ وحدد المستودع العام.",
      work,
      "مواد",
      t.technician
    );
  const p = m.sourceId
    ? await get(orderQuery + "i.id=? AND p.ticketId=? LIMIT 1", [
        m.sourceId,
        t.child,
      ])
    : undefined;
  if (!p || !p.receivedAt) {
    const result = purchase(p);
    if (!p) result.path = queue;
    return result;
  }
  if (!m.delivery)
    return step(
      store,
      "اصرف ثلاث قطع",
      "اختر طلب البلاغ والدفعة المستلمة، حدد ٣ قطع واسم الفني المسند ثم أكد سند الصرف.",
      queue,
      "صرف"
    );
  ids.lot = m.lotId;
  if (
    m.stage === "ready_to_repair" ||
    m.stage === "action_required" ||
    m.actionKind === "fixed"
  )
    return step(
      tech,
      "نفّذ الزيارة وحدد الاستخدام",
      "ابدأ التنفيذ وسجّل الإصلاح. استخدم قطعتين من الثلاث، أعد المتبقية وأرفق صورة النتيجة ثم أنهِ الزيارة.",
      work,
      "تنفيذ",
      t.technician
    );
  if (!m.returned && Number(m.issuedQuantity) > Number(m.usedQuantity))
    return step(
      store,
      "أكد مرتجع الفني",
      "استلم القطعة الزائدة من سند الصرف نفسه وسجّل عودتها إلى دفعتها.",
      queue,
      "مرتجع"
    );
  if (m.stage === "awaiting_review")
    return step(
      manager,
      "راجع نتيجة الزيارة",
      "طابق الاستهلاك والمرتجع مع السند، ثم اعتمد النتيجة لتصبح جاهزة للإغلاق.",
      "/tickets/" + t.child,
      "اعتماد"
    );
  if (m.stage !== "closed")
    return step(
      tech,
      "راجع حالة التنفيذ",
      "استكمل زيارة البلاغ وأغلق أي خطوة معلقة. تحقق من كفاية الكميات.",
      work,
      "",
      t.technician
    );
}

export async function ticket(
  get: Query,
  ids: Row,
  scenario: Scenario
): Promise<Step | undefined> {
  const it = scenario === "IT",
    lead = it ? "it_manager" : manager,
    worker = it ? "it_member" : tech;
  const tag = "TR" + ids.generation + "-" + scenario;
  const title = tag + " " + examples[scenario];
  ids.code = tag;
  const t = await get(
    `SELECT p.id,p.status parentStatus,p.ticketNumber,p.reportedById,
 d.id dept,d.claimedById,d.responsibleManagerId,k.id task,k.convertedTicketId child,
 a.userId assignee,c.status,c.inspectionWorkflowStatus inspection,c.assignedToId technician,c.maintenancePath route,c.ticketNumber childNumber
 FROM tickets p JOIN center_categories cat ON cat.id=p.categoryId
 LEFT JOIN ticket_departments d ON d.ticketId=p.id
 LEFT JOIN ticket_tasks k ON k.ticketDepartmentId=d.id AND k.ticketId=p.id AND k.status<>'cancelled'
 LEFT JOIN ticket_task_assignees a ON a.taskId=k.id
 LEFT JOIN tickets c ON c.id=k.convertedTicketId AND c.parentTicketId=p.id
 WHERE p.parentTicketId IS NULL AND p.reportedById=? AND p.sectionId=? AND p.assetId=? AND p.title=?
 AND ` +
      (it ? "cat.systemKey='it'" : "cat.id=?") +
      " ORDER BY p.id DESC,k.id LIMIT 1",
    [
      ids.purchase_manager,
      ids.branch,
      ids.asset,
      title,
      ...(it ? [] : [ids.center]),
    ]
  );
  if (!t)
    return step(
      "purchase_manager",
      "أنشئ بلاغ " + tag,
      "استخدم العنوان المقترح كاملًا. اختر " +
        (it ? "تقنية المعلومات" : ids.category) +
        " ثم " +
        ids.place.join(" ← ") +
        ". أرفق صورة تجريبية وانتظر رفعها ثم أرسل البلاغ.",
      "/tickets/new",
      "title"
    );
  ids[scenario] = t.id;
  const parent = "/tickets/" + t.id,
    child = "/tickets/" + t.child;
  const ref = t.ticketNumber + " • ";
  if (!t.dept)
    return step(
      manager,
      "افرز البلاغ",
      ref +
        "اختر الصيانة العامة فقط، وحدد مدير الصيانة المسؤول ثم احفظ التحويل.",
      "/triage",
      "فرز"
    );
  if (it && !t.claimedById)
    return step(
      "it_member",
      "استلم بلاغ التقنية",
      ref + "استلم مسؤولية البلاغ حتى يسند النظام إليك مهمته.",
      parent,
      "استلام"
    );
  if (!t.task)
    return step(
      it ? worker : lead,
      "أنشئ مهمة",
      ref +
        "من خطة الجهة أضف مهمة واحدة بوصف «فحص الجهاز واختبار التشغيل» ثم احفظ.",
      parent,
      "مهمة",
      it ? t.claimedById : t.responsibleManagerId
    );
  if (!t.assignee)
    return step(
      lead,
      "أسند المهمة",
      ref + "اختر منفذًا واحدًا من حسابات التدريب واحفظ الإسناد.",
      parent,
      "إسناد",
      t.responsibleManagerId
    );
  if (!t.child)
    return step(
      it ? worker : lead,
      it ? "ابدأ التنفيذ" : "حوّل المهمة لبلاغ فرعي",
      ref +
        "افتح المهمة المسندة واضغط " +
        (it ? "بدء التنفيذ" : "تحويل إلى بلاغ فرعي") +
        " لتسجيل العمل بصورة مستقلة.",
      parent,
      it ? "بدء" : "تحويل",
      it ? t.assignee : t.responsibleManagerId
    );
  const closed = (s: string) => ["closed", "requester_confirmed"].includes(s);
  const number = t.childNumber + " • ";
  if (!it && t.route && t.route !== scenario)
    return step(
      "purchase_manager",
      "المسار المختار مختلف",
      "تم اختيار " +
        t.route +
        " بدل " +
        scenario +
        ". أنشئ بلاغًا جديدًا بالعنوان نفسه لتجربة المسار المطلوب.",
      "/tickets/new",
      "title"
    );
  if (t.status === "under_inspection") {
    if (t.inspection === "maintenance_inspection_submitted_for_review")
      return step(
        manager,
        "راجع الفحص",
        number +
          "راجع تشخيص الفني واعتمده. إذا أعدته مع سبب فسيعود الدليل إلى الفني لتصحيحه.",
        child,
        "اعتماد",
        t.responsibleManagerId
      );
    if (t.inspection === "maintenance_inspection_approved")
      return step(
        manager,
        "حدد مسار " + scenario,
        number +
          "اختر " +
          {
            A: "إصلاحًا داخليًا بلا مواد",
            B: "إصلاحًا يحتاج مواد",
            C: "إصلاحًا خارجيًا مع مبرر «يتطلب معدات ورشة»",
            IT: "تقنية المعلومات",
          }[scenario] +
          " ثم اعتمد المسار.",
        child,
        "مسار",
        t.responsibleManagerId
      );
    return step(
      tech,
      t.inspection?.includes("returned")
        ? "صحح الفحص وأعد إرساله"
        : "افحص الجهاز وأرسل النتيجة",
      number +
        "سجل التشخيص «توقف متقطع» والإجراء المقترح «" +
        examples[scenario] +
        "». أكمل الحقول المطلوبة وأرسل للمراجعة بعد حفظ المسودة.",
      child,
      "فحص",
      t.technician
    );
  }
  if (scenario === "B") {
    const action = await materials(get, t, ids);
    if (action) return action;
  }
  if (scenario === "C") {
    const job = await get(
      "SELECT status,delegateId,purchaseOrderId,assignedTechnicianId FROM external_maintenance_jobs WHERE ticketId=? ORDER BY id DESC LIMIT 1",
      [t.child]
    );
    if (!job)
      return step(
        store,
        "جهز الإصلاح الخارجي",
        number + "اختر الأصل ومندوب المشتريات وأرفق صورة قبل الخروج.",
        "/external-maintenance",
        "تجهيز"
      );
    if (job.status === "purchase_cycle")
      return purchase(
        job.purchaseOrderId
          ? await get(orderQuery + "p.id=? LIMIT 1", [job.purchaseOrderId])
          : undefined,
        true
      );
    const next = externalJob(job, child);
    if (next) return next;
  }
  if (t.status === "work_approved")
    return step(
      worker,
      "ابدأ الإصلاح",
      number + "اقرأ قرار المدير، ثم اضغط بدء الإصلاح لتسجيل وقت التنفيذ.",
      child,
      "بدء",
      t.technician
    );
  if (t.status === "in_progress")
    return step(
      worker,
      "وثّق إنجاز العمل",
      number +
        "سجل «تمت المعالجة واختبار التشغيل» وأرفق صورة تجريبية بعد الإصلاح. انتظر اكتمال الرفع ثم أنهِ العمل.",
      child,
      "إنهاء",
      t.technician
    );
  if (!closed(t.status))
    return step(
      lead,
      "أغلق البلاغ الفرعي",
      number +
        "راجع النتيجة والأدلة. عند جاهزية العمل اختر الإغلاق وأكد القرار.",
      child,
      "إغلاق",
      t.responsibleManagerId
    );
  if (!closed(t.parentStatus))
    return step(
      lead,
      "أغلق البلاغ الرئيسي",
      ref + "تحقق من اكتمال جميع المهام ثم أغلق البلاغ الرئيسي.",
      parent,
      "إغلاق",
      t.responsibleManagerId
    );
  if (
    t.status !== "requester_confirmed" ||
    t.parentStatus !== "requester_confirmed"
  ) {
    const sub = t.status !== "requester_confirmed";
    return step(
      "purchase_manager",
      "أكد إنجاز البلاغ " + (sub ? "الفرعي" : "الرئيسي"),
      (sub ? number : ref) + "راجع الإصلاح بصفتك مقدم البلاغ ثم أكد اكتماله.",
      sub ? child : parent,
      "تأكيد",
      t.reportedById
    );
  }
}

export async function countStock(get: Query, ids: Row) {
  const c = await get(
    `SELECT o.status,o.operationNumber,d.status draft,d.appliedSettlementId,d.preparedById,d.approvedById
 FROM inventory_count_items i JOIN inventory_count_operations o ON o.id=i.operationId
 LEFT JOIN inventory_settlement_drafts d ON d.sourceCountOperationId=o.id WHERE i.lotId=? AND o.warehouseId=? ORDER BY o.id DESC,d.id DESC LIMIT 1`,
    [ids.lot, ids.warehouse]
  );
  if (!c || c.status !== "completed")
    return step(
      store,
      "اجرِ جردًا للدفعة",
      "افتح جردًا دوريًا جزئيًا للمستودع العام. اختر دفعة حلقات التثبيت TR" +
        ids.generation +
        "-B وزد المعدود قطعة عن الدفتري لأغراض التدريب ثم أقفل الجرد.",
      "/inventory-operations",
      "جرد"
    );
  if (c.draft === "pending_review")
    return step(
      "senior_management",
      "راجع التسوية باستقلال",
      "راجع فرق الجرد " +
        c.operationNumber +
        " واعتمده بحساب مختلف عن مُعد التسوية.",
      "/inventory-settlement-review",
      "اعتماد"
    );
  if (!c.appliedSettlementId || c.approvedById === c.preparedById)
    return step(
      store,
      "أرسل مسودة التسوية",
      "اختر الجرد " +
        c.operationNumber +
        " وسجّل سبب فرق تدريبي، ثم أرسل المسودة للمراجعة. إذا لم يوجد فرق، نفّذ جردًا جديدًا بفارق قطعة.",
      "/inventory-operations",
      "تسوية"
    );
  if (!ids.report)
    return step(
      store,
      "تحقق من تقرير الرصيد",
      "افتح تقرير أرصدة المخزون. طابق الرصيد بعد التسوية مع عدد القطع. يكتمل التدريب عند نجاح تحميل التقرير.",
      "/inventory/reports/stock-balance",
      "report"
    );
}
