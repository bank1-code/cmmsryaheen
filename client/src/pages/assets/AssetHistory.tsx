import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, AlertCircle, FileText } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation, useLanguage } from "@/contexts/LanguageContext";
import { useStaticLabels } from "@/hooks/useContentTranslation";
import { useTranslatedField } from "@/hooks/useTranslatedField";
import { STATUS_COLORS, PRIORITY_COLORS } from "@shared/types";

export default function AssetHistory() {
  const [, setLocation] = useLocation();
  const { t, language } = useTranslation();
  const { t: tr } = useLanguage();
  const { getStatusLabel, getPriorityLabel } = useStaticLabels();
  const { getField } = useTranslatedField();
  const [alertsEnabled, setAlertsEnabled] = useState(true);

  // Get assetId from URL params
  const params = new URLSearchParams(window.location.search);
  const assetId = parseInt(params.get("id") || "0");

  if (!assetId) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/assets")}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <Card>
          <CardContent className="p-12 text-center">
            <AlertCircle className="w-12 h-12 mx-auto text-destructive mb-4" />
            <h3 className="font-semibold text-lg mb-1">{tr.common?.error || "خطأ"}</h3>
            <p className="text-sm text-muted-foreground">{tr.assetHistory?.invalidId || "معرّف الأصل غير صحيح"}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { data: asset, isLoading: assetLoading } = trpc.assets.getById.useQuery({ id: assetId });
  const { data: history, isLoading: historyLoading } = trpc.assets.getMaintenanceHistory.useQuery({ id: assetId });
  const { data: stats, isLoading: statsLoading } = trpc.assets.getMaintenanceStats.useQuery({ id: assetId });

  const { data: inspectionResultsList } = trpc.inspectionResults.listByAsset.useQuery({ assetId }, { enabled: !!assetId });

  const locale = language === "ar" ? "ar-SA" : language === "ur" ? "ur-PK" : "en-US";

  if (assetLoading || historyLoading || statsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-32" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/assets")}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <Card>
          <CardContent className="p-12 text-center">
            <AlertCircle className="w-12 h-12 mx-auto text-destructive mb-4" />
            <h3 className="font-semibold text-lg mb-1">{tr.common?.notFound || "غير موجود"}</h3>
            <p className="text-sm text-muted-foreground">{tr.assetHistory?.assetNotFound || "الأصل غير موجود"}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/assets")}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold">{asset.name}</h1>
          <p className="text-sm text-muted-foreground">{asset.assetNumber}</p>
        </div>
      </div>

      {/* Asset Info Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5" />
            معلومات الأصل
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-muted-foreground">{tr.common?.category || "الفئة"}</p>
              <p className="font-semibold">{asset.category || "-"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr.common?.status || "الحالة"}</p>
              <Badge className={STATUS_COLORS[asset.status] || ""}>{asset.status}</Badge>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr.common?.location || "المنطقة"}</p>
              <p className="font-semibold text-sm">{asset.locationDetail || "-"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr.assetHistory?.serialNumber || "الرقم التسلسلي"}</p>
              <p className="font-semibold text-sm">{asset.serialNumber || "-"}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Statistics */}
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-primary">{stats.totalTickets}</div>
              <p className="text-xs text-muted-foreground mt-1">{tr.assetHistory?.totalTickets || "إجمالي البلاغات"}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-orange-500">{stats.openTickets}</div>
              <p className="text-xs text-muted-foreground mt-1">{tr.assetHistory?.openTickets || "بلاغات مفتوحة"}</p>
            </CardContent>
          </Card>

        </div>
      )}

      {/* Tabs */}
      <Tabs defaultValue="tickets" className="w-full">
        <TabsList className="grid w-full grid-cols-1">
          <TabsTrigger value="tickets">البلاغات ({history?.tickets.length || 0})</TabsTrigger>

        </TabsList>

        {/* Tickets Tab */}
        <TabsContent value="tickets" className="space-y-3">
          {!history?.tickets || history.tickets.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <AlertCircle className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
                <p className="text-sm text-muted-foreground">{tr.assetHistory?.noTickets || "لا توجد بلاغات لهذا الأصل"}</p>
              </CardContent>
            </Card>
          ) : (
            history.tickets.map((ticket: any) => (
              <Card
                key={ticket.id}
                className="hover:shadow-md transition-shadow cursor-pointer"
                onClick={() => setLocation(`/tickets/${ticket.id}`)}
              >
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-mono text-muted-foreground">{ticket.ticketNumber}</span>
                        <Badge variant="outline" className={`text-[11px] ${PRIORITY_COLORS[ticket.priority] || ""}`}>
                          {getPriorityLabel(ticket.priority)}
                        </Badge>
                      </div>
                      <h4 className="font-medium truncate">{getField(ticket, "title")}</h4>
                      <p className="text-xs text-muted-foreground mt-1">
                        {new Date(ticket.createdAt).toLocaleDateString(locale)}
                      </p>
                    </div>
                    <Badge className={STATUS_COLORS[ticket.status] || ""}>
                      {getStatusLabel(ticket.status)}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

      </Tabs>

      {/* تنبيهات ذكية */}
      {inspectionResultsList && inspectionResultsList.length > 0 && (() => {
        const severityOrder2 = ["low", "medium", "high", "critical"];
        const total2 = inspectionResultsList.length;
        const rc2: Record<string, number> = {};
        for (const r of inspectionResultsList) {
          if (r.rootCause) rc2[r.rootCause] = (rc2[r.rootCause] || 0) + 1;
        }
        const hs2 = inspectionResultsList.reduce((max, r) => {
          return severityOrder2.indexOf(r.severity) > severityOrder2.indexOf(max) ? r.severity : max;
        }, "low" as string);
        const alerts: string[] = [];
        for (const [cause, cnt] of Object.entries(rc2)) {
          if (cnt >= 3) alerts.push(`⚠️ عطل متكرر: ${cause}`);
        }
        if (hs2 === "high" || hs2 === "critical") alerts.push("⚠️ مستوى الخطورة مرتفع");
        if (total2 >= 5) alerts.push("💡 يوصى بالصيانة الوقائية");
        return (
          <div className="space-y-3 mt-6">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">🧠 تنبيهات ذكية</h3>
              <button
                onClick={() => setAlertsEnabled(v => !v)}
                className={`px-3 py-1 rounded text-sm font-semibold border transition-colors ${
                  alertsEnabled
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white dark:bg-gray-800 text-gray-600 border-gray-300"
                }`}
              >
                {alertsEnabled ? "إخفاء التنبيهات" : "عرض التنبيهات"}
              </button>
            </div>
            {alertsEnabled && (
              alerts.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-2">لا توجد تنبيهات</p>
              ) : (
                <div className="space-y-2">
                  {alerts.map((alert, i) => (
                    <div key={i} className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-300 dark:border-yellow-700 rounded-lg px-4 py-3 text-sm font-bold text-yellow-800 dark:text-yellow-200">
                      {alert}
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        );
      })()}

      {/* تحليل الفحوصات */}
      {inspectionResultsList && inspectionResultsList.length > 0 && (() => {
        const severityOrder = ["low", "medium", "high", "critical"];
        const totalInspections = inspectionResultsList.length;
        const rootCauseCounts: Record<string, number> = {};
        for (const r of inspectionResultsList) {
          if (r.rootCause) rootCauseCounts[r.rootCause] = (rootCauseCounts[r.rootCause] || 0) + 1;
        }
        const mostFrequentRootCause = Object.entries(rootCauseCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "-";
        const highestSeverity = inspectionResultsList.reduce((max, r) => {
          return severityOrder.indexOf(r.severity) > severityOrder.indexOf(max) ? r.severity : max;
        }, "low" as string);
        const severityColorClass: Record<string, string> = {
          low: "text-green-600",
          medium: "text-yellow-600",
          high: "text-orange-600",
          critical: "text-red-600",
        };
        const rootCauseEntries = Object.entries(rootCauseCounts).sort((a, b) => b[1] - a[1]);
        const maxCount = rootCauseEntries[0]?.[1] || 1;
        return (
          <div className="space-y-3 mt-6">
            <h3 className="font-semibold text-base">تحليل الفحوصات</h3>
            <Card>
              <CardContent className="p-4 space-y-2 text-sm">
                <div><span className="font-bold">عدد الفحوصات:</span> {totalInspections}</div>
                <div><span className="font-bold">العطل الأكثر تكراراً:</span> {mostFrequentRootCause}</div>
                <div><span className="font-bold">أعلى خطورة:</span> <span className={`font-bold ${severityColorClass[highestSeverity] || ""}`}>{highestSeverity}</span></div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 space-y-3 text-sm">
                <div className="font-bold mb-2">توزيع الأسباب الجذرية</div>
                {rootCauseEntries.map(([cause, cnt]) => (
                  <div key={cause} className="space-y-1">
                    <div className="flex justify-between">
                      <span>{cause}</span>
                      <span className="font-bold">{cnt}</span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-gray-700 rounded h-2">
                      <div
                        className="bg-blue-500 h-2 rounded"
                        style={{ width: `${Math.round((cnt / maxCount) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        );
      })()}

      {/* سجل الفحوصات */}
      <div className="space-y-3 mt-6">
        <h3 className="font-semibold text-base">سجل الفحوصات</h3>
        {!inspectionResultsList || inspectionResultsList.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">لا توجد فحوصات مسجلة لهذا الأصل</p>
        ) : (
          <div className="space-y-3">
            {inspectionResultsList.map((r) => (
              <Card key={r.id}>
                <CardContent className="p-4 text-sm space-y-1">
                  <div><span className="font-semibold">الخطورة:</span> {r.severity}</div>
                  <div><span className="font-semibold">السبب الجذري:</span> {r.rootCause}</div>
                  <div><span className="font-semibold">النتائج:</span> {r.findings}</div>
                  <div className="text-xs text-muted-foreground">{r.createdAt ? new Date(r.createdAt).toLocaleString(locale) : ""}</div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
