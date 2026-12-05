import { useYourWorkReturn } from "@/hooks/useYourWorkReturn";
import { useEffect } from "react";
import { Link, useSearch } from "wouter";
import type { SeniorLinkedPurchaseOrder as LinkedOrder } from "@shared/senior-linked-purchase";
import { trpc } from "@/lib/trpc";
import { independentReadOptions } from "@/lib/read-transport";
import { mediaUrl } from "@/lib/mediaUrl";
import { useTranslation } from "@/contexts/LanguageContext";
import {
  getLocalizedItemField,
  useStaticLabels,
} from "@/hooks/useContentTranslation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function SeniorLinkedPurchaseOrder({
  orderId,
}: {
  orderId: number;
}) {
  const { t, language, dir } = useTranslation();
  const { isFromYourWork, backToYourWork, backLabel } = useYourWorkReturn();
  const { getPOStatusLabel, getPOItemStatusLabel } = useStaticLabels();
  const query = trpc.purchaseOrders.linkedReadOnly.useQuery(
    { id: orderId },
    { retry: false, ...independentReadOptions }
  );
  const order: LinkedOrder | undefined = query.data;
  const focusedItemId = Number(
    new URLSearchParams(useSearch()).get("itemId") || 0
  );
  const locale =
    language === "ar" ? "ar-SA" : language === "ur" ? "ur-PK" : "en-US";
  const text = {
    ar: {
      readOnly: "استعراض فقط",
      failed: "تعذر تحميل تفاصيل طلب الشراء. أعد المحاولة.",
      retry: "إعادة المحاولة",
      created: "تاريخ الإنشاء",
      submitted: "وقت إرسال الطلب",
    },
    en: {
      readOnly: "View only",
      failed: "Unable to load purchase order details. Please try again.",
      retry: "Try again",
      created: "Created",
      submitted: "Submitted",
    },
    ur: {
      readOnly: "صرف مشاہدہ",
      failed:
        "خریداری کی درخواست کی تفصیلات لوڈ نہیں ہو سکیں۔ دوبارہ کوشش کریں۔",
      retry: "دوبارہ کوشش کریں",
      created: "بنانے کی تاریخ",
      submitted: "ارسال کا وقت",
    },
  }[language];
  useEffect(() => {
    if (!order?.items.some(item => item.id === focusedItemId)) return;
    document
      .getElementById(`senior-linked-purchase-item-${focusedItemId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [order?.id, order?.items, focusedItemId]);
  const date = (value: string | null, dateOnly = false) => {
    if (!value || !Number.isFinite(Date.parse(value))) return "—";
    return dateOnly
      ? new Date(value).toLocaleDateString(locale, { timeZone: "Asia/Riyadh" })
      : new Date(value).toLocaleString(locale, { timeZone: "Asia/Riyadh" });
  };
  const money = (value: string | null) =>
    value == null
      ? "—"
      : `${Number(value).toLocaleString(locale, { maximumFractionDigits: 2 })} ${t.common.currency}`;
  const facts = (entries: [string, string | number | null][]) => (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="break-words text-sm font-medium" dir="auto">
            {value == null || value === "" ? "—" : value}
          </dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div dir={dir} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{t.purchaseOrders.title}</h1>
          <Badge variant="outline" className="mt-2">
            {text.readOnly}
          </Badge>
        </div>
        <Link
          href="/purchase-orders"
          className="text-sm text-primary underline"
          onClick={event => { if (isFromYourWork && backToYourWork()) event.preventDefault(); }}
        >
          {isFromYourWork ? backLabel : t.common.back}
        </Link>
      </div>
      {query.isLoading ? (
        <p role="status">{t.common.loading}</p>
      ) : query.error ? (
        <div role="alert" className="space-y-3 rounded-lg border p-4">
          <p>{text.failed}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            {text.retry}
          </Button>
        </div>
      ) : !order ? (
        <p role="status">{t.common.noData}</p>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                <bdi>{order.poNumber}</bdi>
              </CardTitle>
              <div>
                <Badge variant="secondary">
                  {getPOStatusLabel(order.status)}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {facts([
                [t.purchaseOrders.requestedBy, order.requestedByName],
                [text.created, date(order.createdAt)],
                [text.submitted, date(order.submittedAt)],
              ])}
            </CardContent>
          </Card>
          <h2 className="text-lg font-semibold">
            {t.purchaseOrders.items} ({order.items.length})
          </h2>
          {order.items.length === 0 && <p role="status">{t.common.noData}</p>}
          {order.items.map(item => {
            const name = getLocalizedItemField(item, "itemName", language);
            const description = getLocalizedItemField(
              item,
              "description",
              language
            );
            const photos = [
              [t.purchaseOrders.itemPhoto, item.photoUrl],
              [t.purchaseOrders.invoicePhoto, item.invoicePhotoUrl],
              [t.purchaseOrders.purchasedItemPhoto, item.purchasedPhotoUrl],
              [t.purchaseOrders.warehousePhoto, item.warehousePhotoUrl],
            ].filter((photo): photo is [string, string] => Boolean(photo[1]));
            return (
              <Card
                key={item.id}
                id={`senior-linked-purchase-item-${item.id}`}
                data-focused={item.id === focusedItemId ? "true" : undefined}
                className={
                  item.id === focusedItemId
                    ? "scroll-mt-6 ring-2 ring-primary"
                    : undefined
                }
              >
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base break-words" dir="auto">
                      {name}
                    </CardTitle>
                    <Badge variant="secondary">
                      {getPOItemStatusLabel(item.status)}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {description && (
                    <div>
                      <p className="text-xs text-muted-foreground">
                        {t.purchaseOrders.specifications}
                      </p>
                      <p
                        className="whitespace-pre-wrap break-words text-sm"
                        dir="auto"
                      >
                        {description}
                      </p>
                    </div>
                  )}
                  {facts([
                    [t.purchaseOrders.quantity, item.quantity],
                    [t.purchaseOrders.unit, item.unit],
                    [
                      t.purchaseOrders.requiredDate,
                      date(item.requiredDate, true),
                    ],
                    [t.tickets.site, item.siteName],
                    [t.tickets.section, item.sectionName],
                    [t.tickets.asset, item.assetName],
                    [t.purchaseOrders.delegate, item.delegateName],
                    [t.purchaseOrders.supplier, item.supplierName],
                    [
                      t.workflow.purchase.supplierInvoiceNumber,
                      item.supplierInvoiceNumber,
                    ],
                  ])}
                  {(item.estimatedUnitCost != null ||
                    item.actualUnitCost != null) && (
                    <div className="rounded-lg bg-muted/30 p-3">
                      {facts([
                        [
                          t.purchaseOrders.estimatedUnitCost,
                          money(item.estimatedUnitCost),
                        ],
                        [
                          t.purchaseOrders.estimatedTotal,
                          money(item.estimatedTotalCost),
                        ],
                        [
                          t.purchaseOrders.actualUnitCost,
                          money(item.actualUnitCost),
                        ],
                        [
                          t.purchaseOrders.actualTotal,
                          money(item.actualTotalCost),
                        ],
                      ])}
                    </div>
                  )}
                  {item.notes && (
                    <div>
                      <p className="text-xs text-muted-foreground">
                        {t.common.notes}
                      </p>
                      <p
                        className="whitespace-pre-wrap break-words text-sm"
                        dir="auto"
                      >
                        {item.notes}
                      </p>
                    </div>
                  )}
                  {photos.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4">
                      {photos.map(([label, source]) => (
                        <figure key={label} className="min-w-0">
                          <figcaption className="mb-1 text-xs text-muted-foreground">
                            {label}
                          </figcaption>
                          <img
                            src={mediaUrl(source)}
                            alt={`${label} — ${name}`}
                            loading="lazy"
                            className="h-32 w-full rounded-lg border object-contain"
                          />
                        </figure>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}
