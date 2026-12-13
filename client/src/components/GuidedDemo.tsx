import React, { createContext, useContext, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  BookOpenCheck,
  ChevronDown,
  GraduationCap,
  LogOut,
  MousePointer2,
  RotateCcw,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const training =
  typeof document !== "undefined" &&
  /(?:^|; *)cmms_training=1(?:;|$)/.test(document.cookie);
const accountHint = "guided-next-account";
type Guide = {
  generation: number;
  phase: number;
  phases: string[];
  digest: string;
  done: boolean;
  admin: boolean;
  switchUser: boolean;
  username: string;
  role: string;
  completed: string[];
  action?: { title: string; body: string; path: string; focus: string };
  example?: {
    title: string;
    place: string[];
    category: string;
    asset: number;
    branch: number;
    center: number;
  };
};
const Course = createContext<Guide | undefined>(undefined);
async function api(path: string, body: object = {}): Promise<Guide> {
  const r = await fetch("/api/guide/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-cmms-guide": "1" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const json = await r.json().catch(() => null);
  if (!r.ok || !json)
    throw Error(json?.error || "تعذر الاتصال بالتدريب. أعد المحاولة.");
  return json;
}
async function changeMode(path: string, password?: string) {
  await api(path, { password });
  if (path === "init") sessionStorage.setItem(accountHint, "demo-admin");
  else sessionStorage.removeItem(accountHint);
  localStorage.removeItem("manus-runtime-user-info");
  localStorage.setItem("cmms-mode-change", String(Date.now()));
  window.location.replace("/login");
}

export function TrainingEntry({
  collapsed = false,
  login = false,
}: {
  collapsed?: boolean;
  login?: boolean;
}) {
  const [open, set] = useState(false),
    [password, setPass] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function go(path: string) {
    wait(true);
    fail("");
    try {
      await changeMode(path, password);
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  if (training) {
    if (!login) return null;
    const name = sessionStorage.getItem(accountHint);
    return (
      <section
        dir="rtl"
        className="mb-4 rounded-xl bg-teal-50 border border-teal-200 p-3 text-sm text-teal-950"
      >
        <strong className="flex items-center gap-2">
          <GraduationCap size={18} />
          بيئة تدريب منفصلة
        </strong>
        <p className="my-1">
          سجّل الدخول بحساب التدريب{" "}
          {name && <bdi className="font-bold">{name}</bdi>} لمتابعة التجربة.
          بيانات التشغيل لا تعمل هنا.
        </p>
        <button
          type="button"
          onClick={() => go("exit")}
          className="underline"
          disabled={busy}
        >
          العودة إلى دخول النظام الفعلي
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => set(true)}
        title="بدء تجربة النظام"
        aria-label="بدء تجربة النظام"
        className={
          login
            ? "mb-4 flex items-center justify-center gap-2 text-xs text-primary mx-auto hover:underline"
            : "flex shrink-0 mx-2 mb-2 gap-2 items-center justify-center rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-300 py-2 text-xs font-bold hover:bg-teal-500/20"
        }
      >
        <GraduationCap size={18} />
        {!collapsed && (login ? "دخول التدريب" : "بدء تجربة النظام")}
      </button>
      <Dialog
        open={open}
        onOpenChange={v => {
          set(v);
          setPass("");
          fail("");
        }}
      >
        <DialogContent dir="rtl" className="max-w-md text-right">
          <DialogTitle className="flex gap-2 items-center">
            <GraduationCap className="text-teal-600" />
            تجربة رياحين دمشق
          </DialogTitle>
          <DialogDescription className="leading-6">
            ستعمل في مساحة تدريب مشتركة بحسابات مستقلة. بلاغاتها ومخزونها
            منفصلان عن التشغيل. استخدم أسماء وصورًا تجريبية فقط.
          </DialogDescription>
          <ol className="grid gap-1.5 text-sm list-decimal mr-5">
            <li>تهيئة المنطقة والفرع والأصل والحسابات</li>
            <li>الإصلاح الداخلي والشراء والمرتجع</li>
            <li>الورشة الخارجية وتقنية المعلومات</li>
            <li>الجرد والتسوية ومراجعة الرصيد</li>
          </ol>
          {login ? (
            <p className="text-sm">
              يلزم حساب تدريب سبق إنشاؤه. للتهيئة الأولى، سجّل الدخول في النظام
              الفعلي كمدير واختر «بدء تجربة النظام».
            </p>
          ) : (
            <>
              <p className="text-sm">
                للمرة الأولى فقط، اختر كلمة مرور جديدة لحساب{" "}
                <bdi>demo-admin</bdi>. إذا سبق إعداد التدريب، اترك الحقل فارغًا
                للمتابعة بكلمتك السابقة.
              </p>
              <Input
                aria-label="كلمة مرور مدير التدريب"
                autoComplete="new-password"
                type="password"
                value={password}
                onChange={e => setPass(e.target.value)}
                placeholder="١٠ أحرف على الأقل عند التهيئة"
              />
              <p className="text-xs text-muted-foreground">
                سيتم تسجيل خروجك من التشغيل في جميع تبويبات هذا المتصفح. احفظ
                عملك أولًا.
              </p>
            </>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button disabled={busy} onClick={() => go(login ? "enter" : "init")}>
            {busy
              ? "جارٍ الاتصال…"
              : login
                ? "الانتقال لدخول التدريب"
                : "بدء التجربة أو استئنافها"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function useTrainingTicket(form: {
  title: string;
  assetId: string;
  categoryId: string;
  sectionId: string;
}) {
  const ex = useContext(Course)?.example;
  if (!ex) return "";
  if (form.title.trim() !== ex.title)
    return "اضغط «استخدم» تحت العنوان لربط البلاغ بهذه التجربة.";
  if (+form.categoryId !== ex.center)
    return "اختر تصنيف «" + ex.category + "» لهذا المسار.";
  if (+form.sectionId !== ex.branch)
    return "اختر " + ex.place[0] + " ثم " + ex.place[1] + ".";
  if (+form.assetId !== ex.asset)
    return "اختر الأصل «" + ex.place[2] + "» لإكمال الربط.";
  return "";
}

export function TicketHint({
  field,
  apply,
}: {
  field: string;
  apply?: (title: string) => void;
}) {
  const e = useContext(Course)?.example;
  if (!e) return null;
  const hints: Record<string, string> = {
    title:
      "العنوان يميز بلاغ التجربة. استخدم الصيغة كاملة ليتابع الدليل البلاغ الصحيح.",
    description:
      "اشرح ما لاحظته ومتى حدث. مثال «يتوقف الجهاز بعد دقائق من التشغيل».",
    priority: "تحدد أولوية المعالجة. أبقِها متوسطة لهذا المثال.",
    categoryId: "التصنيف يحدد مسار الاستقبال. اختر «" + e.category + "».",
    siteId: "المنطقة تجمع الفروع. اختر «" + e.place[0] + "».",
    sectionId: "الفرع يحدد نطاق مسؤوليتك. تحقق من اختيار «" + e.place[1] + "».",
    assetId: "اختر «" + e.place[2] + "» ليرتبط سجل صيانته بالبلاغ.",
    locationDetail: "ساعد الفني في الوصول، مثل «بجوار المدخل في قاعة التشغيل».",
    photo:
      "صورة واحدة على الأقل لتوثيق الحالة قبل الإصلاح. انتظر اكتمال الرفع قبل الإرسال.",
  };
  return (
    <div
      className="text-xs text-teal-800 dark:text-teal-200 leading-5 rounded-lg bg-teal-500/10 px-3 py-1.5"
      dir="rtl"
    >
      {hints[field]}
      {apply && (
        <button
          type="button"
          className="block font-bold underline text-start"
          onClick={() => apply(e.title)}
        >
          استخدم «<bdi>{e.title}</bdi>»
        </button>
      )}
    </div>
  );
}

export function GuidedDemo({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === "cmms-mode-change") window.location.replace("/login");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return training ? (
    <TrainingSession>{children}</TrainingSession>
  ) : (
    <>{children}</>
  );
}
function TrainingSession({ children }: { children: React.ReactNode }) {
  const me = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const id = me.data?.id;
  const qc = useQueryClient();
  const [location, navigate] = useLocation();
  const [small, collapse] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const logout = trpc.auth.logout.useMutation();
  const {
    data: g,
    isError,
    refetch,
  } = useQuery<Guide>({
    queryKey: ["guided", id],
    queryFn: () => api("progress"),
    enabled: !!id,
    retry: 1,
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });
  const [dialog, setDialog] = useState<"exit" | "restart" | null>(null);
  useEffect(() => {
    if (!id) return;
    const refresh = () =>
      void qc.invalidateQueries({ queryKey: ["guided", id] });
    const unsubscribe = qc.getMutationCache().subscribe(e => {
      if (e.type === "updated" && e.action.type === "success") refresh();
    });
    const queryOff = qc.getQueryCache().subscribe(e => {
      if (
        e.type === "updated" &&
        e.action.type === "success" &&
        String(e.query.queryKey[0]) === "inventoryReports,stockBalance"
      )
        refresh();
    });
    return () => {
      unsubscribe();
      queryOff();
    };
  }, [id, qc]);
  useEffect(() => {
    collapse(false);
    fail("");
  }, [g?.digest, g?.done, g?.switchUser]);
  const a = g?.action;
  function highlight() {
    if (!a?.focus) return false;
    const el = Array.from(
      document.querySelectorAll<HTMLElement>("[data-training], button")
    ).find(
      node =>
        node.getClientRects().length > 0 &&
        !node.closest("[data-guide-panel]") &&
        (node.dataset.training === a.focus ||
          (node.tagName === "BUTTON" &&
            node.innerText.trim().includes(a.focus)))
    );
    if (!el) return false;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.animate(
      [
        { outline: "3px solid #14b8a6", outlineOffset: "5px" },
        { outline: "4px solid #0d9488", outlineOffset: "2px" },
      ],
      { duration: 900, iterations: 4, direction: "alternate" }
    );
    return true;
  }
  useEffect(() => {
    if (!small || !a || location !== a.path.split("?")[0]) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (highlight() || ++tries >= 16) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [small, location, g?.digest]);
  async function act(method: "switch" | "restart" | "exit") {
    wait(true);
    fail("");
    try {
      if (method === "exit") return await changeMode("exit");
      if (method === "restart") {
        await api("restart", { generation: g?.generation });
        setDialog(null);
        await refetch();
        return;
      }
      await logout.mutateAsync();
      sessionStorage.setItem(accountHint, g!.username);
      window.location.replace("/login");
    } catch (e) {
      fail((e as Error).message);
      setDialog(null);
    } finally {
      wait(false);
    }
  }
  return (
    <Course.Provider value={g}>
      {children}
      {id && (
        <aside
          dir="rtl"
          data-guide-panel
          className="fixed bottom-3 left-3 z-[45] max-w-[calc(100vw-1.5rem)] text-right print:hidden"
        >
          {small ? (
            <button
              className="flex items-center gap-2 rounded-full bg-teal-800 px-4 py-2 text-xs font-semibold text-white shadow-lg"
              onClick={() => collapse(false)}
            >
              <GraduationCap size={18} />
              تدريب •{" "}
              {g?.switchUser ? "تبديل الحساب" : a?.title || "دليل التجربة"}
            </button>
          ) : (
            <section className="w-[350px] max-w-full overflow-auto max-h-[76dvh] rounded-2xl shadow-2xl border border-teal-600/40 bg-background text-foreground">
              <header className="bg-teal-900 px-4 py-3 text-white flex items-center gap-2">
                <GraduationCap size={21} />
                <b className="text-sm grow">
                  التدريب المعزول {g && " · " + (g.phase + 1) + " من ٦"}
                </b>
                <button title="تصغير الدليل" onClick={() => collapse(true)}>
                  <ChevronDown size={20} />
                </button>
                <button
                  title="مغادرة التدريب"
                  onClick={() => setDialog("exit")}
                >
                  <X size={17} />
                </button>
              </header>
              <div className="p-4 space-y-3 text-sm" aria-live="polite">
                {isError ? (
                  <>
                    <p role="alert">تعذرت قراءة التقدم. لا تكرر الحفظ.</p>
                    <Button onClick={() => refetch()}>إعادة التحقق</Button>
                  </>
                ) : !g ? (
                  <p>جارٍ التحقق من آخر خطوة محفوظة…</p>
                ) : (
                  <>
                    <div className="flex gap-1">
                      {g.phases.map((s, i) => (
                        <span
                          key={s}
                          title={s}
                          className={
                            "h-1 flex-1 rounded-full " +
                            (g.done || i <= g.phase
                              ? "bg-teal-600"
                              : "bg-muted")
                          }
                        />
                      ))}
                    </div>
                    {g.done ? (
                      <>
                        <BookOpenCheck className="text-teal-600" />
                        <h2 className="text-base font-bold">
                          أتممت التجربة بنجاح
                        </h2>
                        <p>
                          اكتملت مسارات البلاغات الأربعة والجرد والتسوية وتحميل
                          تقرير الرصيد.
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="text-xs text-muted-foreground">
                          {g.phases[g.phase]} · {g.role}
                        </div>
                        {g.switchUser ? (
                          <>
                            <h2 className="font-bold text-base">
                              حان دور {g.role}
                            </h2>
                            <p>
                              تم حفظ التقدم. سجّل الدخول بحساب التدريب{" "}
                              <bdi className="font-bold">{g.username}</bdi>{" "}
                              لإكمال الخطوة بصلاحياته.
                            </p>
                            <Button
                              disabled={busy}
                              className="w-full"
                              onClick={() => act("switch")}
                            >
                              <LogOut size={16} />
                              خروج وتبديل الحساب
                            </Button>
                          </>
                        ) : (
                          a && (
                            <>
                              <h2 className="text-base font-bold">{a.title}</h2>
                              <p className="leading-6">{a.body}</p>
                              <Button
                                className="w-full"
                                onClick={() => {
                                  collapse(true);
                                  if (
                                    window.location.pathname +
                                      window.location.search !==
                                    a.path
                                  )
                                    navigate(a.path);
                                }}
                              >
                                <MousePointer2 size={15} />
                                فهمت، انتقل للتنفيذ
                              </Button>
                              <p className="text-[11px] text-muted-foreground">
                                يتقدم الدليل تلقائيًا بعد تحقق النظام من
                                النتيجة.
                              </p>
                            </>
                          )
                        )}
                      </>
                    )}
                    {g.admin && (
                      <button
                        className="text-xs inline-flex items-center gap-1 text-muted-foreground"
                        onClick={() => setDialog("restart")}
                      >
                        <RotateCcw size={12} />
                        بدء دورة جديدة
                      </button>
                    )}
                  </>
                )}
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
              </div>
            </section>
          )}
        </aside>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={open => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent dir="rtl">
          <DialogTitle>
            {dialog === "restart" ? "بدء دورة تدريب جديدة؟" : "مغادرة التدريب؟"}
          </DialogTitle>
          <DialogDescription>
            {dialog === "restart"
              ? "سيبدأ جميع المتدربين دورة جديدة مع الاحتفاظ بالحسابات والهيكل والسجلات السابقة. سيُستبدل التقدم المشترك الحالي."
              : "سيُحفظ التقدم. ستحتاج إلى تسجيل الدخول مجددًا للنظام الفعلي."}
          </DialogDescription>
          <Button disabled={busy} onClick={() => dialog && act(dialog)}>
            {dialog === "restart" ? "ابدأ دورة جديدة" : "العودة لتسجيل الدخول"}
          </Button>
        </DialogContent>
      </Dialog>
    </Course.Provider>
  );
}
