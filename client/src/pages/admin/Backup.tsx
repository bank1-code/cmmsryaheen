import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Download, Upload, Loader2, Database, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/LanguageContext";
import { parseExternalTimestamp } from "@shared/externalMaintenanceReturnTime";
import { isOwnerOrAdminRole } from "@shared/restricted-module-policy";

const copyByLanguage = {
  ar: {
    title: "تصدير جزئي لبيانات النظام",
    description: "يحفظ بيانات 11 جدولًا من النظام القديم. لا يشمل جميع وحدات النظام أو الملفات المرفوعة، ولا يمثل نسخة شاملة قابلة للاستعادة.",
    create: "إنشاء ملف تصدير جزئي", createDescription: "حفظ ملف JSON للبيانات المشمولة فقط.",
    createNow: "إنشاء ملف الآن", savedToast: "تم حفظ ملف التصدير الجزئي",
    restore: "الاستعادة غير متاحة", restoreDescription: "هذا التصدير الجزئي لا يدعم استعادة قاعدة البيانات. يلزم حل نسخ احتياطي شامل ومختبر للاستعادة.",
    previous: "ملفات التصدير المحفوظة", empty: "لا توجد ملفات تصدير محفوظة", loading: "جارٍ تحميل ملفات التصدير…",
    saved: "تصدير جزئي محفوظ", tables: "جداول", records: "سجلات", download: "تنزيل JSON", error: "تعذر تحميل ملفات التصدير",
  },
  en: {
    title: "Partial system data export",
    description: "Saves data from 11 legacy tables. It does not include every system module or uploaded file and is not a complete restorable backup.",
    create: "Create a partial export", createDescription: "Save a JSON file containing only the included data.",
    createNow: "Create file now", savedToast: "Partial export file saved",
    restore: "Restore unavailable", restoreDescription: "This partial export cannot restore the database. Recovery requires a complete, tested backup solution.",
    previous: "Saved export files", empty: "No saved export files", loading: "Loading export files…",
    saved: "Partial export saved", tables: "tables", records: "records", download: "Download JSON", error: "Could not load export files",
  },
  ur: {
    title: "سسٹم کے ڈیٹا کی جزوی برآمد",
    description: "پرانے سسٹم کے 11 جدولوں کا ڈیٹا محفوظ ہوتا ہے۔ اس میں تمام ماڈیول یا اپ لوڈ شدہ فائلیں شامل نہیں اور یہ مکمل قابل بحالی بیک اپ نہیں ہے۔",
    create: "جزوی برآمد بنائیں", createDescription: "صرف شامل ڈیٹا کی JSON فائل محفوظ کریں۔",
    createNow: "اب فائل بنائیں", savedToast: "جزوی برآمد کی فائل محفوظ ہو گئی",
    restore: "بحالی دستیاب نہیں", restoreDescription: "اس جزوی برآمد سے ڈیٹا بیس بحال نہیں کیا جا سکتا۔ بحالی کے لیے مکمل اور آزمودہ بیک اپ درکار ہے۔",
    previous: "محفوظ برآمدی فائلیں", empty: "کوئی برآمدی فائل محفوظ نہیں", loading: "برآمدی فائلیں لوڈ ہو رہی ہیں…",
    saved: "جزوی برآمد محفوظ", tables: "جدول", records: "ریکارڈ", download: "JSON ڈاؤن لوڈ کریں", error: "برآمدی فائلیں لوڈ نہیں ہو سکیں",
  },
};

export function formatBackupDate(value: Date | string | null | undefined, locale: string): string {
  const date = value ? parseExternalTimestamp(value) : null;
  return date ? new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Riyadh", calendar: "gregory", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date) : "—";
}

export function formatBackupSize(value: number | null | undefined, locale: string): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  const unit = value < 1024 ? "B" : value < 1024 * 1024 ? "KB" : "MB";
  const size = unit === "B" ? value : unit === "KB" ? value / 1024 : value / (1024 * 1024);
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(size)} ${unit}`;
}

/** Use the authenticated media handler, never a stored public/external URL. */
export function backupDownloadHref(fileKey: string | null | undefined, name: string): string | null {
  if (!fileKey || !fileKey.startsWith("cmms/backups/") || !fileKey.endsWith(".json") || fileKey.length > 1000
    || /[\\\x00-\x1f?#]|%(?:2e|2f|5c|25)/i.test(fileKey)
    || fileKey.split("/").some(part => !part || part === "." || part === "..")) return null;
  const query = new URLSearchParams({ key: fileKey, download: "1", filename: `${name || "partial-export"}.json` });
  return `/api/media?${query.toString()}`;
}

export default function Backup() {
  const { language } = useTranslation();
  const copy = copyByLanguage[language === "ar" ? "ar" : language === "ur" ? "ur" : "en"];
  const locale = language === "ar" ? "ar-SA" : language === "ur" ? "ur-PK" : "en-US";
  const { user, authenticatedUser } = useAuth();
  const actor = authenticatedUser ?? user;
  const canManage = actor?.isActive === 1 && isOwnerOrAdminRole(actor?.role);
  const { data: backups, isLoading, isError, refetch } = trpc.backups.list.useQuery();
  const createMut = trpc.backups.create.useMutation({
    onSuccess: () => { toast.success(copy.savedToast); refetch(); },
    onError: (error: { message: string }) => toast.error(error.message),
  });

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-bold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground mt-1">{copy.description}</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-6 flex flex-col items-center text-center gap-4">
            <Download className="w-6 h-6 text-primary" />
            <div><h2 className="font-semibold">{copy.create}</h2><p className="text-sm text-muted-foreground mt-1">{copy.createDescription}</p></div>
            <Button className="w-full" disabled={!canManage || createMut.isPending} onClick={() => { if (canManage) createMut.mutate(); }}>
              {createMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}{copy.createNow}
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6 flex flex-col items-center text-center gap-4">
            <Upload className="w-6 h-6 text-muted-foreground" />
            <div><h2 className="font-semibold">{copy.restore}</h2><p id="backup-restore-unavailable" className="text-sm text-muted-foreground mt-1">{copy.restoreDescription}</p></div>
            <Button variant="outline" className="w-full" disabled aria-describedby="backup-restore-unavailable">{copy.restore}</Button>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardContent className="p-6">
          <h2 className="font-semibold mb-4">{copy.previous}</h2>
          {isLoading ? <p role="status" className="text-sm text-muted-foreground">{copy.loading}</p> : isError ? <p role="alert" className="text-sm text-destructive">{copy.error}</p> : !backups?.length ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground"><Database className="w-12 h-12 mb-3 opacity-40" /><p className="text-sm">{copy.empty}</p></div>
          ) : (
            <div className="space-y-3">
              {backups.map(backup => {
                const href = canManage ? backupDownloadHref(backup.fileKey, backup.name) : null;
                return <div key={backup.id} className="flex flex-wrap items-center justify-between gap-3 p-3 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <Database className="w-5 h-5 text-muted-foreground" />
                    <div>
                      <p className="text-sm font-medium">{formatBackupDate(backup.createdAt, locale)}</p>
                      <p className="text-xs text-muted-foreground">{backup.tablesCount ?? "—"} {copy.tables} · {backup.recordsCount ?? "—"} {copy.records} · {formatBackupSize(backup.fileSize, locale)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-emerald-600 border-emerald-200 bg-emerald-50"><CheckCircle2 className="w-3 h-3 ml-1" />{copy.saved}</Badge>
                    {href && <Button variant="outline" size="sm" asChild><a href={href}><Download className="w-4 h-4" />{copy.download}</a></Button>}
                  </div>
                </div>;
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
