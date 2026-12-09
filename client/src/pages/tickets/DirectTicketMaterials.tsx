import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ExecutionPanel } from "../maintenance-teams/ExecutionPanel";
import { useTranslation } from "@/contexts/LanguageContext";
import { toast } from "sonner";

type Row = {itemName:string; quantity:number; unit:string};
export function DirectTicketMaterials({ticketId,actorId,role,assignment,canRequest,onChanged}: {
  ticketId:number;actorId:number;role:string;assignment:{assignmentId:number}|null|undefined;
  canRequest:boolean;onChanged:()=>void;
}) {
 const {language} = useTranslation();
 const [open,setOpen]=useState(false),[items,setItems]=useState<Row[]>([{itemName:"",quantity:1,unit:""}]),[reason,setReason]=useState("");
 const l=(ar:string,en:string)=>language==="ar"?ar:en;
 const request=trpc.tickets.requestExecutionMaterials.useMutation({onSuccess:()=>{toast.success(l("أُرسل احتياج المواد إلى المستودع العام","Materials requested from the main warehouse"));setOpen(false);onChanged();},onError:error=>toast.error(error.message)});
 if(assignment) return <section className="rounded-lg border p-4"><ExecutionPanel assignmentId={assignment.assignmentId} actorId={actorId} role={role} language={language} onChanged={onChanged}/></section>;
 if(!canRequest)return null;
 return <section className="rounded-lg border p-4 space-y-3">
  <h3 className="font-semibold">{l("مواد البلاغ من المستودع العام","Ticket materials from main warehouse")}</h3>
  {!open?<Button onClick={()=>setOpen(true)}>{l("طلب مواد من المستودع","Request materials")}</Button>:<>
   {items.map((row,index)=><div key={index} className="grid gap-2 sm:grid-cols-[1fr_110px_130px_auto]">
    <Input aria-label={l("اسم المادة","Material name")} placeholder={l("اسم المادة","Material name")} value={row.itemName} disabled={request.isPending} onChange={e=>setItems(rows=>rows.map((r,i)=>i===index?{...r,itemName:e.target.value}:r))}/>
    <Input type="number" min={1} step={1} aria-label={l("الكمية","Quantity")} value={row.quantity} disabled={request.isPending} onChange={e=>setItems(rows=>rows.map((r,i)=>i===index?{...r,quantity:Number(e.target.value)}:r))}/>
    <Input aria-label={l("الوحدة","Unit")} placeholder={l("الوحدة","Unit")} value={row.unit} disabled={request.isPending} onChange={e=>setItems(rows=>rows.map((r,i)=>i===index?{...r,unit:e.target.value}:r))}/>
    <Button variant="ghost" disabled={request.isPending||items.length===1} onClick={()=>setItems(rows=>rows.filter((_,i)=>i!==index))}>{l("حذف","Remove")}</Button>
   </div>)}
   <Button variant="outline" disabled={request.isPending||items.length>=20} onClick={()=>setItems(rows=>[...rows,{itemName:"",quantity:1,unit:""}])}>{l("إضافة مادة","Add material")}</Button>
   <Textarea aria-label={l("ملاحظات للمستودع","Warehouse notes")} value={reason} maxLength={2000} disabled={request.isPending} onChange={e=>setReason(e.target.value)}/>
   <div className="flex gap-2"><Button disabled={request.isPending||items.some(r=>!r.itemName.trim()||!r.unit.trim()||!Number.isSafeInteger(r.quantity)||r.quantity<=0)} onClick={()=>request.mutate({ticketId,items:items.map(r=>({...r,itemName:r.itemName.trim(),unit:r.unit.trim()})),reason})}>{l("إرسال للمستودع العام","Send to main warehouse")}</Button><Button variant="outline" disabled={request.isPending} onClick={()=>setOpen(false)}>{l("إلغاء","Cancel")}</Button></div>
  </>}
 </section>;
}
