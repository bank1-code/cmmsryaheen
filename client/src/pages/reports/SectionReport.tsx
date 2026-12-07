import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Building2, Clock, Wrench, Package, TrendingUp, Zap } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";

export default function SectionReport() {
  const { t } = useLanguage();
  const [siteFilter, setSiteFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const { data: sites = [] } = trpc.sites.list.useQuery();
  const { data: report, isLoading } = trpc.reports.sectionReport.useQuery({
    siteId: siteFilter !== "all" ? Number(siteFilter) : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  const sections = report?.sections || [];

  const formatHours = (hours: number | null) => {
    if (hours === null) return "-";
    if (hours < 24) return `${hours} ${t.sectionReport.hours}`;
    return `${Math.round(hours / 24 * 10) / 10} ${t.sectionReport.days}`;
  };

  // Ticket totals within the selected section/date scope.

  const totalEmergency = sections.reduce((sum: number, s: any) => sum + (s.emergencyCount ?? 0), 0);

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Building2 className="w-6 h-6 text-primary" />
          {t.sectionReport.title}
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          {t.sectionReport.subtitle}
        </p>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-4 pb-4">
          <div className="flex flex-wrap gap-4 items-end">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t.common.site}</Label>
              <Select value={siteFilter} onValueChange={setSiteFilter}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder={t.sectionReport.allSites} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.sectionReport.allSites}</SelectItem>
                  {sites.map((s: any) => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t.common.from}</Label>
              <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-[160px]" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t.common.to}</Label>
              <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-[160px]" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1,2,3].map(i => <Card key={i}><CardContent className="p-4"><Skeleton className="h-16 w-full" /></CardContent></Card>)}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card>
            <CardContent className="pt-4 pb-4 flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Building2 className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t.sectionReport.sectionCount}</p>
                <p className="text-2xl font-bold">{sections.length}</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 pb-4 flex items-center gap-3">
              <div className="p-2 rounded-lg bg-orange-100 dark:bg-orange-900/30">
                <Wrench className="w-5 h-5 text-orange-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t.sectionReport.totalTickets}</p>
                <p className="text-2xl font-bold">{report?.totalTickets || 0}</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-4 pb-4 flex items-center gap-3">
              <div className="p-2 rounded-lg bg-red-100 dark:bg-red-900/30">
                <Zap className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t.sectionReport.emergency}</p>
                <p className="text-2xl font-bold text-red-600">{totalEmergency}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sections Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <TrendingUp className="w-4 h-4" />
            {t.sectionReport.sectionDetails}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              {[1,2,3,4].map(i => <Skeleton key={i} className="h-16 w-full" />)}
            </div>
          ) : sections.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Building2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>لا توجد أقسام مسجّلة</p>
              <p className="text-xs mt-1">أضف أقساماً من صفحة "الأقسام" أولاً</p>
            </div>
          ) : (
            <div className="space-y-4">
              {sections.map((section: any) => (
                <div key={section.sectionId} className="border rounded-lg p-4 space-y-3">
                  {/* Section Header */}
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-primary" />
                      <span className="font-semibold">{section.sectionName}</span>
                      {section.urgentTickets > 0 && (
                        <Badge variant="destructive" className="text-xs">
                          {section.urgentTickets} عاجل
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-4 text-sm text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Package className="w-3.5 h-3.5" />
                        {section.totalAssets} أصل
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        متوسط الإغلاق: {formatHours(section.avgCloseTimeHours)}
                      </span>
                    </div>
                  </div>

                  {/* Stats Row */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="bg-muted/40 rounded-lg p-2 text-center">
                      <p className="text-xs text-muted-foreground">مفتوحة</p>
                      <p className="text-lg font-bold text-orange-500">{section.openTickets}</p>
                    </div>
                    <div className="bg-muted/40 rounded-lg p-2 text-center">
                      <p className="text-xs text-muted-foreground">مغلقة</p>
                      <p className="text-lg font-bold text-emerald-500">{section.closedTickets}</p>
                    </div>
                    <div className="bg-muted/40 rounded-lg p-2 text-center">
                      <p className="text-xs text-muted-foreground">عاجلة/حرجة</p>
                      <p className="text-lg font-bold text-red-500">{section.urgentTickets}</p>
                    </div>

                    <div className="bg-muted/40 rounded-lg p-2 text-center">
                      <p className="text-xs text-muted-foreground">تكلفة الصيانة</p>
                      <p className="text-lg font-bold">
                        {section.maintenanceCost > 0 ? `${section.maintenanceCost.toLocaleString()} ر.س` : "-"}
                      </p>
                    </div>
                  </div>

                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  );
}
