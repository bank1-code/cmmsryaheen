import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TicketWarehouseLotSelection } from "./TicketWarehouseLotSelection";
import type { WarehouseLotSelection } from "@shared/warehouse-lot-selection";

/** The warehouse explicitly selects the physical stock. A similar name never creates a link. */
export function TicketManualMaterialIssue({ assignmentId, needId, quantity, unit, recipients, busy, language, onIssue, onPurchase, onIdentify }: {
  assignmentId: number; needId: number; quantity: number; unit: string;
  recipients: Array<{ id: number; name: string }>; busy: boolean; language: string;
  onIssue(inventoryId: number, recipientId: number, selection: WarehouseLotSelection): void;
  onPurchase(): void;
  onIdentify?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [inventoryId, setInventoryId] = useState(0);
  const [recipientId, setRecipientId] = useState(0);
  const [selection, setSelection] = useState<WarehouseLotSelection>({ mode: "fifo" });
  const [ready, setReady] = useState(true);
  const text = (ar: string, en: string, ur: string) => language === "ar" ? ar : language === "ur" ? ur : en;
  const stock = trpc.ticketTeamExecution.materialStockChoices.useQuery({ assignmentId, needId, search }, { retry: false, enabled: quantity > 0 });
  const selected = stock.data?.find(row => row.inventoryId === inventoryId);
  return <div className="space-y-3 rounded-lg border p-3">
    <p className="text-sm">{text("حدد المادة الفعلية من المستودع العام، ثم أكد صرف", "Select actual main-warehouse stock, then approve issuing", "ٹیم اسٹاک منتخب کریں اور اجرا منظور کریں")} {quantity} {unit}.</p>
    <Input aria-label={text("بحث في المخزون", "Search stock", "اسٹاک تلاش کریں")} value={search} maxLength={200} onChange={event => { setSearch(event.target.value); setInventoryId(0); }} />
    {stock.error && <p role="alert">{stock.error.message}</p>}
    <select className="h-10 w-full rounded-md border bg-background px-2" aria-label={text("المادة المخزنية", "Inventory item", "اسٹاک آئٹم")} value={inventoryId || ""} disabled={busy || stock.isFetching} onChange={event => { setInventoryId(Number(event.target.value)); setSelection({ mode: "fifo" }); }}>
      <option value="">{text("اختر سجل المخزون", "Choose inventory record", "اسٹاک ریکارڈ منتخب کریں")}</option>
      {(stock.data || []).map(row => <option key={row.inventoryId} value={row.inventoryId}>{row.name} · {row.code} · {row.available} {row.unit}</option>)}
    </select>
    {selected && <TicketWarehouseLotSelection assignmentId={assignmentId} needId={needId} inventoryId={inventoryId} required={quantity} unit={unit} value={selection} onChange={setSelection} onReadyChange={setReady} disabled={busy} language={language} />}
    <select className="h-10 w-full rounded-md border bg-background px-2" aria-label={text("المستلم الفعلي", "Actual recipient", "اصل وصول کنندہ")} value={recipientId || ""} disabled={busy} onChange={event => setRecipientId(Number(event.target.value))}>
      <option value="">{text("اختر المستلم", "Choose recipient", "وصول کنندہ منتخب کریں")}</option>
      {recipients.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
    </select>
    <Button disabled={busy || !selected || selected.available < quantity || !recipientId || !ready || stock.isFetching} onClick={() => onIssue(inventoryId, recipientId, selection)}>{text("اعتماد وصرف كامل الاحتياج", "Approve and issue full need", "منظوری اور مکمل اجرا")}</Button>
    {onIdentify && <Button variant="outline" disabled={busy} onClick={onIdentify}>{text("تحديد صنف من الكتالوج", "Identify catalog item", "کیٹلاگ آئٹم کی شناخت")}</Button>}
    <Button variant="outline" disabled={busy} onClick={onPurchase}>{text("فتح نموذج شراء المادة", "Open material purchase form", "مواد کی خریداری کا فارم")}</Button>
  </div>;
}
