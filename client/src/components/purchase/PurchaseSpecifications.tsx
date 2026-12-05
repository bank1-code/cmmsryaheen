import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { independentReadOptions } from "@/lib/read-transport";
import { mediaUrl } from "@/lib/mediaUrl";
import { compressImage } from "@/hooks/useOfflineUpload";
import { MAX_SPECIFICATION_REJECTION_PHOTOS as MAX_REJECTION_PHOTOS, MAX_SPECIFICATION_REJECTION_PHOTO_BYTES, type SpecificationRejectionPhoto } from "@shared/purchase-specifications";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Camera, Loader2, RotateCcw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

export interface PurchaseSpecificationRow {
  id: number;
  revision: number;
  status: string;
  purchaseOrderId: number;
  poNumber: string;
  purchaseOrderItemId: number;
  itemName: string;
  quantity: number | string;
  unit: string;
  receiptNumber: string;
  warehouseName: string;
  lotCode: string;
  supplierName: string;
  invoiceNumber: string;
  receivedAt: Date | string | null;
  purchasedPhotoUrl?: string | null;
  invoicePhotoUrl?: string | null;
  warehousePhotoUrl?: string | null;
  notes?: string | null;
  remainingReturnableQuantity?: number | string;
  rejectedQuantity?: number | string;
  rejectedRemainingQuantity?: number | string;
  canOpenOrder?: boolean;
  rejectionPhotos?: SpecificationRejectionPhoto[];
}

type SpecificationPage = { rows: PurchaseSpecificationRow[]; total: number; page: number; pageSize: number };

type RejectionDraftPhoto = {
  id: string; file: File; previewUrl: string; status: "uploading" | "ready" | "error";
  fileKey?: string; fileUrl?: string; error?: string;
};

export async function uploadSpecificationRejectionPhoto(file: File, signal: AbortSignal): Promise<{ fileKey: string; fileUrl: string }> {
  const compressed = await compressImage(file);
  if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
  if (compressed.size > MAX_SPECIFICATION_REJECTION_PHOTO_BYTES) throw Error("حجم الصورة بعد الضغط يتجاوز 10 ميجابايت؛ اختر صورة أصغر");
  const body = new FormData();
  body.append("file", compressed, compressed.type === "image/jpeg" ? "specification-rejection.jpg" : file.name);
  let response: Response;
  try { response = await fetch("/api/upload", { method: "POST", body, credentials: "include", signal }); }
  catch {
    if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
    throw Error("تعذر الاتصال أثناء رفع الصورة؛ أعد المحاولة أو احذفها قبل تأكيد الرفض");
  }
  if (!response.ok) {
    if (response.status === 401) throw Error("انتهت جلسة الدخول؛ سجّل الدخول وأعد المحاولة");
    if (response.status === 413) throw Error("حجم الصورة أكبر من المسموح؛ اختر صورة أصغر");
    if (response.status === 415) throw Error("تعذر قبول الصورة؛ اختر صورة JPEG أو PNG أو WebP");
    throw Error("تعذر رفع الصورة؛ أعد المحاولة أو احذفها قبل تأكيد الرفض");
  }
  let uploaded: any;
  try { uploaded = await response.json(); } catch { throw Error("تعذر تأكيد رفع الصورة؛ أعد المحاولة"); }
  if (typeof uploaded?.fileKey !== "string" || !uploaded.fileKey || typeof uploaded?.url !== "string" || !uploaded.url) {
    throw Error("تعذر تأكيد رفع الصورة؛ أعد المحاولة");
  }
  return { fileKey: uploaded.fileKey, fileUrl: uploaded.url };
}

/** One synchronous ref reserves the same four slots for camera and gallery selections. */
export function useSpecificationRejectionPhotos(enabled: boolean) {
  const [photos, setPhotos] = useState<RejectionDraftPhoto[]>([]);
  const photosRef = useRef<RejectionDraftPhoto[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controllers.current.forEach(controller => controller.abort());
      photosRef.current.forEach(photo => URL.revokeObjectURL(photo.previewUrl));
    };
  }, []);
  const update = (change: (previous: RejectionDraftPhoto[]) => RejectionDraftPhoto[]) => {
    if (!active.current) return;
    photosRef.current = change(photosRef.current);
    setPhotos(photosRef.current);
  };
  const upload = async (photo: RejectionDraftPhoto) => {
    if (!enabled || !active.current) return;
    const controller = new AbortController();
    controllers.current.set(photo.id, controller);
    update(previous => previous.map(current => current.id === photo.id ? { ...current, status: "uploading", error: undefined } : current));
    try {
      const result = await uploadSpecificationRejectionPhoto(photo.file, controller.signal);
      if (!active.current || !photosRef.current.some(current => current.id === photo.id)) return;
      update(previous => previous.map(current => current.id === photo.id ? { ...current, ...result, status: "ready" } : current));
    } catch (error) {
      if (!active.current || !photosRef.current.some(current => current.id === photo.id)) return;
      update(previous => previous.map(current => current.id === photo.id ? { ...current, status: "error", error: error instanceof Error ? error.message : "تعذر رفع الصورة" } : current));
    } finally { controllers.current.delete(photo.id); }
  };
  const addPhotos = (files: File[]) => {
    if (!enabled || !active.current) return;
    const remaining = MAX_REJECTION_PHOTOS - photosRef.current.length;
    if (files.length > remaining) toast.error("يمكن إرفاق أربع صور فقط للرفض");
    const additions: RejectionDraftPhoto[] = [];
    for (const file of files.slice(0, Math.max(0, remaining))) {
      if (!(file.type.startsWith("image/") || ((!file.type || file.type === "application/octet-stream") && /\.(jpe?g|png|webp|gif|heic|heif|bmp|tiff?)$/i.test(file.name)))) {
        toast.error("اختر ملف صورة فقط"); continue;
      }
      if (!file.size || file.size > 16 * 1024 * 1024) { toast.error("اختر صورة غير فارغة لا يتجاوز حجمها 16 ميجابايت قبل الضغط"); continue; }
      additions.push({ id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), status: "uploading" });
    }
    update(previous => [...previous, ...additions]);
    additions.forEach(photo => { void upload(photo); });
  };
  const removePhoto = (id: string) => {
    if (!enabled) return;
    const photo = photosRef.current.find(current => current.id === id);
    controllers.current.get(id)?.abort();
    if (photo) URL.revokeObjectURL(photo.previewUrl);
    update(previous => previous.filter(current => current.id !== id));
  };
  const retryPhoto = (id: string) => {
    if (!enabled) return;
    const photo = photosRef.current.find(current => current.id === id);
    if (photo?.status === "error") void upload(photo);
  };
  const photoKeys = () => {
    if (!enabled || !active.current) return null;
    if (photosRef.current.length === 0) return [];
    return photosRef.current.length > 0 && photosRef.current.every(photo => photo.status === "ready" && photo.fileKey)
      ? Array.from(new Set(photosRef.current.map(photo => photo.fileKey!))) : null;
  };
  return { photos, addPhotos, removePhoto, retryPhoto, photoKeys };
}

export function SpecificationRejectionDialog({ row, rejectedQuantity, initialNotes, saving, canDecide, onClose, onConfirm }: {
  row: PurchaseSpecificationRow; rejectedQuantity: number; initialNotes: string; saving: boolean; canDecide: boolean;
  onClose: () => void; onConfirm: (notes: string, photoKeys: string[]) => Promise<unknown>;
}) {
  const [reason, setReason] = useState(initialNotes);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);
  const submitLock = useRef(false);
  const gallery = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null);
  const busy = saving || submitting;
  const images = useSpecificationRejectionPhotos(canDecide && !busy);
  const partial = rejectedQuantity < Number(row.quantity);
  const approvedQuantity = Math.round((Number(row.quantity) - rejectedQuantity) * 1000) / 1000;
  const photosReady = images.photos.length === 0 || (images.photos.length > 0 && images.photos.every(photo => photo.status === "ready"));
  const confirm = async () => {
    const keys = images.photoKeys();
    if (!canDecide || busy || submitLock.current || keys === null || (partial && !reason.trim())) return;
    submitLock.current = true; setSubmitting(true);
    try { await onConfirm(reason.trim(), keys); } catch { /* The existing decision mutation displays its user-facing error. */ }
    finally { submitLock.current = false; setSubmitting(false); }
  };
  return <Dialog open={canDecide} onOpenChange={open => { if (!open && !busy && !preview) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>تأكيد رفض مطابقة المواصفات</DialogTitle></DialogHeader>
      <p className="font-semibold" dir="auto">{row.itemName}</p>
      <div className="space-y-2"><Label htmlFor="specification-confirm-rejected-quantity">الكمية المرفوضة ({row.unit})</Label>
        <Input id="specification-confirm-rejected-quantity" type="number" readOnly value={rejectedQuantity} dir="ltr" />
        <p className="text-sm text-muted-foreground">ستُرفض {rejectedQuantity} {row.unit}، وتُعتمد {approvedQuantity} {row.unit} كمطابقة.</p>
      </div>
      <div className="space-y-2"><Label htmlFor="specification-rejection-reason">سبب الرفض {partial ? "*" : "(اختياري)"}</Label>
        <Textarea id="specification-rejection-reason" value={reason} required={partial} maxLength={2000} disabled={busy || !canDecide} onChange={event => setReason(event.target.value)} />
      </div>
      <div className="space-y-3"><p className="text-sm font-medium">صور توضح سبب الرفض (اختياري) — {images.photos.length} / 4</p>
        <p className="text-xs text-muted-foreground">حتى أربع صور. تُضغط الصور قبل الرفع، وبحد 10 ميجابايت للصورة بعد الضغط.</p>
        <input ref={gallery} type="file" accept="image/*" multiple className="hidden" aria-label="اختيار صور الرفض من الجهاز" disabled={busy || !canDecide || images.photos.length >= MAX_REJECTION_PHOTOS} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; images.addPhotos(files); }} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="التقاط صورة للرفض" disabled={busy || !canDecide || images.photos.length >= MAX_REJECTION_PHOTOS} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; images.addPhotos(files); }} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy || !canDecide || images.photos.length >= MAX_REJECTION_PHOTOS} onClick={() => camera.current?.click()}><Camera className="h-4 w-4" />التقاط صورة</Button>
          <Button type="button" variant="outline" disabled={busy || !canDecide || images.photos.length >= MAX_REJECTION_PHOTOS} onClick={() => gallery.current?.click()}><Upload className="h-4 w-4" />رفع من الجهاز</Button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{images.photos.map((photo, index) => <div key={photo.id} className="space-y-2 rounded border p-2">
          <button type="button" className="w-full" aria-label={`تكبير صورة الرفض ${index + 1}`} onClick={() => setPreview({ url: photo.previewUrl, label: `صورة الرفض ${index + 1}` })}><img src={photo.previewUrl} alt={`صورة الرفض ${index + 1}`} className="h-20 w-full rounded object-contain" /></button>
          {photo.status === "uploading" && <p className="flex items-center gap-1 text-xs" role="status"><Loader2 className="h-3 w-3 animate-spin" />جارٍ رفع الصورة</p>}
          {photo.status === "error" && <p role="alert" className="text-xs text-destructive">{photo.error}</p>}
          <div className="flex gap-1">{photo.status === "error" && <Button type="button" size="icon" variant="outline" disabled={busy || !canDecide} aria-label={`إعادة رفع صورة الرفض ${index + 1}`} onClick={() => images.retryPhoto(photo.id)}><RotateCcw className="h-4 w-4" /></Button>}
            <Button type="button" size="icon" variant="outline" disabled={busy || !canDecide} aria-label={`حذف صورة الرفض ${index + 1}`} onClick={() => images.removePhoto(photo.id)}><Trash2 className="h-4 w-4" /></Button>
          </div>
        </div>)}</div>
      </div>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="destructive" disabled={busy || !canDecide || !photosReady || (partial && !reason.trim())} onClick={() => { void confirm(); }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}تأكيد الرفض</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>إلغاء</Button></div>
      <Dialog open={!!preview} onOpenChange={open => { if (!open) setPreview(null); }}>
        <DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{preview?.label || "صورة الرفض"}</DialogTitle></DialogHeader>
          {preview && <img src={preview.url} alt={preview.label} className="max-h-[75vh] w-full object-contain" />}
          <Button type="button" variant="outline" onClick={() => setPreview(null)}>إغلاق المعاينة</Button>
        </DialogContent>
      </Dialog>
    </DialogContent>
  </Dialog>;
}

function SpecificationFacts({ row }: { row: PurchaseSpecificationRow }) {
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold" dir="auto">{row.itemName}</h3>
      {row.canOpenOrder === false ? <span className="font-mono text-sm">{row.poNumber}</span> : <Link className="font-mono text-sm text-primary underline" href={`/purchase-orders/${row.purchaseOrderId}`}>{row.poNumber}</Link>}
    </div>
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {[
        ["الكمية المستلمة", `${row.quantity} ${row.unit || ""}`],
        ...((row.status === "rejected" || row.status === "partial") ? [["الكمية المرفوضة", `${Number(row.rejectedQuantity) > 0 ? row.rejectedQuantity : row.quantity} ${row.unit || ""}`]] : []),
        ["المورد", row.supplierName || "—"],
        ["رقم الفاتورة", row.invoiceNumber || "—"],
        ["سند الاستلام", row.receiptNumber || "—"],
        ["المستودع", row.warehouseName || "—"],
        ["اللوت", row.lotCode || "—"],
      ].map(([label, value]) => <div key={label} className="flex flex-wrap gap-2">
        <dt className="text-muted-foreground">{label}:</dt><dd dir="auto">{value}</dd>
      </div>)}
    </dl>
  </>;
}

function PageControls({ data, page, onPageChange, busy }: {
  data?: SpecificationPage; page: number; onPageChange: (page: number) => void; busy?: boolean;
}) {
  const pages = Math.max(1, Math.ceil((data?.total || 0) / (data?.pageSize || 10)));
  if (pages <= 1) return null;
  return <div className="flex items-center justify-between gap-2">
    <Button variant="outline" size="sm" disabled={busy || page <= 1} onClick={() => onPageChange(page - 1)}>السابق</Button>
    <span className="text-sm">{page} / {pages}</span>
    <Button variant="outline" size="sm" disabled={busy || page >= pages} onClick={() => onPageChange(page + 1)}>التالي</Button>
  </div>;
}

export function SpecificationReviewList({ data, isLoading, error, page, onPageChange, onDecisionSaved, canDecide = true }: {
  data?: SpecificationPage;
  isLoading: boolean;
  error?: { message: string } | null;
  page: number;
  onPageChange: (page: number) => void;
  onDecisionSaved: () => void;
  canDecide?: boolean;
}) {
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [rejectedQuantities, setRejectedQuantities] = useState<Record<string, string>>({});
  const [rejection, setRejection] = useState<{ row: PurchaseSpecificationRow; quantity: number; notes: string } | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);
  const decide = trpc.purchaseSpecifications.decide.useMutation({
    onSuccess: (result, input) => {
      if (result.status === "partial") toast.success(`تم رفض ${result.rejectedQuantity} واعتماد ${result.approvedQuantity}؛ ظهرت الكمية المرفوضة في المرتجعات`);
      else toast.success(input.decision === "approved" ? "تمت مطابقة المواصفات؛ يمكن للمستودع استكمال الإجراءات" : "تم رفض المطابقة وإظهار الصنف للمستودع لبدء الإرجاع");
      if (input.decision === "rejected") { setRejection(null); setPreview(null); }
      onDecisionSaved();
    },
    onError: error => toast.error(error.message),
  });
  return <section className="space-y-4" aria-label="مطابقة المواصفات">
    <p className="text-sm text-muted-foreground">الأصناف المستلمة والموجّهة للإنشاءات. تنتظر الكمية قرار المطابقة قبل التحويل أو الصرف.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
    {isLoading ? <Loader2 className="h-5 w-5 animate-spin" aria-label="جارٍ تحميل المطابقة" /> : !error && !data?.rows.length ? <Card><CardContent className="p-6 text-center text-muted-foreground">لا توجد أصناف بانتظار مطابقة المواصفات</CardContent></Card> : null}
    {(data?.rows || []).map(row => {
      const quantityKey = `${row.id}:${row.revision}`;
      const rejectedValue = rejectedQuantities[quantityKey] ?? String(row.quantity);
      const rejectedQuantity = Number(rejectedValue);
      const rejectionValid = rejectedValue.trim() !== "" && Number.isFinite(rejectedQuantity)
        && rejectedQuantity > 0 && rejectedQuantity <= Number(row.quantity)
        && (rejectedQuantity === Number(row.quantity) || Number.isInteger(rejectedQuantity))
        && Math.abs(rejectedQuantity * 1000 - Math.round(rejectedQuantity * 1000)) < 0.00001;
      const partialRejection = rejectionValid && rejectedQuantity < Number(row.quantity);
      const approvedQuantity = Math.round((Number(row.quantity) - rejectedQuantity) * 1000) / 1000;
      const photos = [
        { label: "صورة الصنف عند الاستلام", url: row.warehousePhotoUrl },
        { label: "صورة الصنف المشترى", url: row.purchasedPhotoUrl },
        { label: "صورة الفاتورة", url: row.invoicePhotoUrl },
      ].filter(photo => !!photo.url);
      return <Card key={row.id} id={`purchase-specification-${row.id}`}><CardContent className="space-y-4 p-4">
        <SpecificationFacts row={row} />
        {!!photos.length && <div className="flex flex-wrap gap-3">
          {photos.map(photo => <button key={photo.label} type="button" className="space-y-1 text-xs" onClick={() => setPreview({ url: mediaUrl(photo.url), label: photo.label })}>
            <img className="h-20 w-24 rounded border object-contain" src={mediaUrl(photo.url)} alt={photo.label} />
            <span>{photo.label}</span>
          </button>)}
        </div>}
        {canDecide && <>
        <div className="space-y-2">
          <Label htmlFor={`specification-rejected-quantity-${row.id}`}>الكمية المراد رفضها ({row.unit})</Label>
          <Input id={`specification-rejected-quantity-${row.id}`} type="number" inputMode="decimal" min="0.001" max={Number(row.quantity)} step="0.001"
            value={rejectedValue} disabled={decide.isPending} aria-invalid={!rejectionValid} dir="ltr"
            onChange={event => setRejectedQuantities(old => ({ ...old, [quantityKey]: event.target.value }))} />
          {!rejectionValid ? <p role="alert" className="text-sm text-destructive">أدخل كمية صحيحة أكبر من صفر ولا تتجاوز الكمية المستلمة. الرفض الكامل يحتفظ بكمية الاستلام الأصلية.</p>
            : <p className="text-sm text-muted-foreground" role="status">عند تأكيد الرفض: تُرفض {rejectedQuantity} {row.unit}، وتُعتمد {approvedQuantity} {row.unit} كمطابقة.</p>}
          <p className="text-sm text-muted-foreground">زر «مطابق — موافقة» يعتمد كامل الكمية المستلمة.</p>
        </div>
        <Textarea aria-label={`ملاحظات مطابقة ${row.poNumber} — ${row.itemName}`} placeholder={partialRejection ? "سبب رفض الكمية (إجباري)" : "ملاحظات المطابقة (اختياري)"} required={partialRejection} maxLength={2000} value={notes[row.id] || ""} disabled={decide.isPending} onChange={event => setNotes(old => ({ ...old, [row.id]: event.target.value }))} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: row.id, revision: row.revision, decision: "approved", notes: notes[row.id]?.trim() || undefined })}>مطابق — موافقة</Button>
          <Button variant="destructive" disabled={decide.isPending || !rejectionValid} onClick={() => setRejection({ row, quantity: rejectedQuantity, notes: notes[row.id] || "" })}>غير مطابق — رفض</Button>
        </div></>}
      </CardContent></Card>;
    })}
    <PageControls data={data} page={page} onPageChange={onPageChange} busy={decide.isPending} />
    {canDecide && rejection && <SpecificationRejectionDialog key={`${rejection.row.id}:${rejection.row.revision}`} row={rejection.row} rejectedQuantity={rejection.quantity} initialNotes={rejection.notes} saving={decide.isPending} canDecide={canDecide}
      onClose={() => { setRejection(null); setPreview(null); }}
      onConfirm={(reason, photoKeys) => decide.mutateAsync({ id: rejection.row.id, revision: rejection.row.revision, decision: "rejected", rejectedQuantity: rejection.quantity,
        notes: reason || undefined, rejectionPhotoKeys: photoKeys })} />}
    <Dialog open={!!preview} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{preview?.label || "صورة الصنف"}</DialogTitle></DialogHeader>
        {preview && <img src={preview.url} alt={preview.label} className="max-h-[75vh] w-full object-contain" />}
        <Button variant="outline" onClick={() => setPreview(null)}>إغلاق</Button>
      </DialogContent>
    </Dialog>
  </section>;
}

export function RejectedSpecificationReturns({ centerMode = false, search = "", readOnly = false }: { centerMode?: boolean; search?: string; readOnly?: boolean } = {}) {
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);
  const query = trpc.purchaseSpecifications.rejectedReturns.useQuery({ page, pageSize: 10 }, independentReadOptions);
  const loadedRows = query.data?.rows || [];
  const searchTerm = centerMode ? search.trim().toLocaleLowerCase() : "";
  const visibleRows = searchTerm ? loadedRows.filter((row: PurchaseSpecificationRow) => [row.itemName, row.poNumber, row.lotCode,
    row.supplierName, row.invoiceNumber, row.receiptNumber, row.warehouseName, row.notes]
    .some(value => String(value ?? "").toLocaleLowerCase().includes(searchTerm))) : loadedRows;
  return <section className="space-y-3" aria-label="مرفوضة في مطابقة المواصفات">
    <h2 className="font-semibold">مرفوضة في مطابقة المواصفات {query.data ? `(${query.data.total})` : ""}</h2>
    <p className="text-sm text-muted-foreground">{readOnly ? "هذه الكميات لم يُنفّذ إرجاعها بعد. يمكنك استعراض تفاصيلها وصور الرفض." : "هذه الكميات لم يُنفّذ إرجاعها بعد. افتح الصنف لاستكمال مرتجع المورد بالإجراء المعتاد."}</p>
    {query.error && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
    {query.isLoading && <Loader2 className="h-5 w-5 animate-spin" aria-label="جارٍ تحميل الأصناف المرفوضة" />}
    {centerMode && query.data && <p className="text-sm text-muted-foreground" role="status">البحث في الصفحة الحالية فقط — المعروض {visibleRows.length} من {loadedRows.length}. إجمالي المرفوضات: {query.data.total}.</p>}
    {!query.isLoading && !query.error && !loadedRows.length && <p className="text-sm text-muted-foreground">{centerMode && (searchTerm || (query.data?.total || 0) > 0) ? "لا توجد بيانات في الصفحة الحالية؛ يمكنك تغيير الصفحة أو البحث." : "لا توجد كميات مرفوضة تنتظر الإرجاع"}</p>}
    {centerMode && searchTerm && !query.isLoading && !query.error && loadedRows.length > 0 && visibleRows.length === 0 && <p className="text-sm text-muted-foreground">لا توجد نتائج مطابقة في الصفحة الحالية؛ جرّب صفحة أخرى أو غيّر البحث.</p>}
    {visibleRows.map((row: PurchaseSpecificationRow) => <Card key={row.id}><CardContent className="space-y-3 p-4">
      <SpecificationFacts row={row} />
      <p className="text-sm">المتبقي القابل للإرجاع: {row.remainingReturnableQuantity} {row.unit}</p>
      {row.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">ملاحظات المطابقة: {row.notes}</p>}
      {!!row.rejectionPhotos?.length && <div className="space-y-2"><p className="text-sm font-medium">صور توضح سبب الرفض</p><div className="flex flex-wrap gap-3">
        {row.rejectionPhotos.map((photo, index) => <button key={photo.id} type="button" aria-label={`تكبير صورة الرفض ${index + 1} — ${row.poNumber}`} onClick={() => setPreview({ url: mediaUrl(photo.fileUrl || photo.fileKey), label: `صورة الرفض ${index + 1} — ${row.poNumber}` })}>
          <img src={mediaUrl(photo.fileUrl || photo.fileKey)} alt={`صورة الرفض ${index + 1}`} className="h-20 w-24 rounded border object-contain" />
        </button>)}
      </div></div>}
      {!readOnly && <Link href={`/warehouse/return?specificationId=${row.id}${centerMode ? "&returnTo=returns-center&returnTab=specifications" : ""}`}><Button size="sm" variant="outline">بدء الإرجاع للمورد</Button></Link>}
    </CardContent></Card>)}
    <PageControls data={query.data} page={page} onPageChange={setPage} />
    <Dialog open={!!preview} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{preview?.label || "صورة الرفض"}</DialogTitle></DialogHeader>
        {preview && <img src={preview.url} alt={preview.label} className="max-h-[75vh] w-full object-contain" />}
        <Button variant="outline" onClick={() => setPreview(null)}>إغلاق</Button>
      </DialogContent>
    </Dialog>
  </section>;
}
