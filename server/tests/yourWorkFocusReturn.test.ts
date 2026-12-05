import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
const externalPath="client/src/pages/purchase/ExternalMaintenanceWarehouseTab.tsx";
const settlementPath="client/src/components/inventory/SettlementReviewPanel.tsx";
const source=(file:string)=>ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function declaration(file:string,name:string){
 const tree=source(file);let text="";
 const walk=(node:ts.Node)=>{if(ts.isVariableDeclaration(node)&&node.name.getText(tree)===name&&node.initializer)text=node.initializer.getText(tree);else if(ts.isFunctionDeclaration(node)&&node.name?.text===name)text=node.getText(tree).replace(/^export\s+/,"");ts.forEachChild(node,walk);};walk(tree);if(!text)throw Error(`Missing ${name}`);return text;
}
function evaluate(text:string,scope:Record<string,unknown>){return vm.runInNewContext(ts.transpileModule(`(${text})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{URLSearchParams,...scope});}
const match=evaluate(declaration(externalPath,"externalWorkFocusMatches"),{});
function closeExternal({origin=true,query="?workJob=20",navigate=true}:{origin?:boolean;query?:string;navigate?:boolean}={}){
 const back=vi.fn(()=>navigate),clear=vi.fn();
 const focused=evaluate(declaration(externalPath,"isFocusedExternalRow"),{window:{location:{search:query}},externalWorkFocusMatches:match});
 const close=evaluate(declaration(externalPath,"closeFocusedExternal"),{isFromYourWork:origin,isFocusedExternalRow:focused,backToYourWork:back});
 return{back,clear,close:(row:any,pending=false)=>close(row,clear,pending)};
}
function closeSettlement({origin=true,query="?draftId=30",selected=30,busy=false,navigate=true}:{origin?:boolean;query?:string;selected?:number;busy?:boolean;navigate?:boolean}={}){
 const back=vi.fn(()=>navigate),selectedClear=vi.fn(),decisionClear=vi.fn();
 const focused=evaluate(declaration(settlementPath,"isFocusedYourWorkDraft"),{window:{location:{search:query}},isFromYourWork:origin,selectedId:selected});
 const close=evaluate(declaration(settlementPath,"closeSelectedDraft"),{busy,isFocusedYourWorkDraft:focused,backToYourWork:back,setSelectedId:selectedClear,setDecision:decisionClear});
 return{back,selectedClear,decisionClear,close};
}
function dialogChange(file:string,openIncludes:string){
 const tree=source(file);let handler="";
 const walk=(node:ts.Node)=>{if(ts.isJsxOpeningElement(node)&&node.tagName.getText(tree)==="Dialog"){
   const attributes=node.attributes.properties.filter(ts.isJsxAttribute);
   const open=attributes.find(a=>a.name.getText(tree)==="open");
   if(open?.initializer?.getText(tree).includes(openIncludes)){
    const change=attributes.find(a=>a.name.getText(tree)==="onOpenChange");
    handler=((change?.initializer as ts.JsxExpression)?.expression)?.getText(tree)??"";
   }
 }ts.forEachChild(node,walk);};walk(tree);if(!handler)throw Error(`Missing modal ${openIncludes}`);return handler;
}

describe("Your Work external main-modal return",()=>{
 it("matches only the exact requested job or item, giving a valid job precedence",()=>{
  expect(match({job:{id:20}},"?workJob=20")).toBe(true);
  expect(match({job:{id:21}},"?workJob=20&workItem=5")).toBe(false);
  expect(match({ticketItemId:5},"?workItem=5")).toBe(true);
  expect(match({job:{ticketItemId:5}},"?workItem=5")).toBe(true);
  for(const query of ["","?workJob=0","?workItem=-1","?workItem=abc"])expect(match({ticketItemId:5,job:{id:20}},query)).toBe(false);
 });
 it("returns the source-focused main form without clearing a different local state",()=>{
  const f=closeExternal();f.close({job:{id:20}});expect(f.back).toHaveBeenCalledTimes(1);expect(f.clear).not.toHaveBeenCalled();
 });
 it("also returns an item-focused preparation form",()=>{
  const f=closeExternal({query:"?workItem=5"});f.close({ticketItemId:5});expect(f.back).toHaveBeenCalledTimes(1);expect(f.clear).not.toHaveBeenCalled();
 });
 it("keeps another row's modal local even when the page originally came from Your Work",()=>{
  const f=closeExternal();f.close({job:{id:21}});expect(f.back).not.toHaveBeenCalled();expect(f.clear).toHaveBeenCalledTimes(1);
 });
 it("keeps direct/sidebar entries local despite identical focus parameters",()=>{
  const f=closeExternal({origin:false});f.close({job:{id:20}});expect(f.back).not.toHaveBeenCalled();expect(f.clear).toHaveBeenCalledTimes(1);
 });
 it("does not navigate or close while the focused source operation is pending",()=>{
  const f=closeExternal();f.close({job:{id:20}},true);expect(f.back).not.toHaveBeenCalled();expect(f.clear).not.toHaveBeenCalled();
 });
 it("preserves the old non-origin local-close behavior while pending",()=>{
  const f=closeExternal({origin:false});f.close({job:{id:20}},true);expect(f.back).not.toHaveBeenCalled();expect(f.clear).toHaveBeenCalledTimes(1);
 });
 it("falls back to local closing if the origin becomes unavailable",()=>{
  const f=closeExternal({navigate:false});f.close({job:{id:20}});expect(f.back).toHaveBeenCalledTimes(1);expect(f.clear).toHaveBeenCalledTimes(1);
 });
 it.each([["detailsRow","detailsRow"],["prepareTicket","prepareTicket"],["receiveRow","receiveRow"]])("wires the %s main close handler only on actual close",(open,row)=>{
  const close=vi.fn(),clear=vi.fn();
  const callback=evaluate(dialogChange(externalPath,open),{[row]:{job:{id:20}},closeFocusedExternal:close,setDetailsRow:clear,setPrepareTicket:clear,setReceiveRow:clear,prepareMut:{isPending:false},receiveMut:{isPending:false}});
  callback(true);expect(close).not.toHaveBeenCalled();callback(false);expect(close).toHaveBeenCalledTimes(1);
 });
 it("preserves the handover pending guard before origin return",()=>{
  const close=vi.fn();const callback=evaluate(dialogChange(externalPath,"handoverRow"),{handoverRow:{job:{id:20}},handoverMut:{isPending:true},closeFocusedExternal:close,setHandoverRow:vi.fn(),setHandoverConfirmation:vi.fn()});
  callback(false);expect(close).not.toHaveBeenCalled();
 });
 it("does not turn the nested route-review dialog into origin navigation",()=>{
  const clear=vi.fn();const callback=evaluate(dialogChange(externalPath,"returnTicket"),{returnRoute:{isPending:false},setReturnTicket:clear});callback(false);expect(clear).toHaveBeenCalledWith(null);
 });
});
describe("Your Work settlement main-modal return",()=>{
 it("returns only the exact selected draft and leaves successful-return state to navigation",()=>{
  const f=closeSettlement();f.close();expect(f.back).toHaveBeenCalledTimes(1);expect(f.selectedClear).not.toHaveBeenCalled();expect(f.decisionClear).not.toHaveBeenCalled();
 });
 it.each([{origin:false},{selected:31},{query:"?draftId=-1"},{query:""},{query:"?draftId=abc"}])("keeps a non-origin or different draft local: %j",options=>{
  const f=closeSettlement(options);f.close();expect(f.back).not.toHaveBeenCalled();expect(f.selectedClear).toHaveBeenCalledWith(null);expect(f.decisionClear).toHaveBeenCalledWith(null);
 });
 it("retains the existing busy guard without navigation or state loss",()=>{
  const f=closeSettlement({busy:true});f.close();expect(f.back).not.toHaveBeenCalled();expect(f.selectedClear).not.toHaveBeenCalled();expect(f.decisionClear).not.toHaveBeenCalled();
 });
 it("falls back to the existing local close if the source actor/history no longer matches",()=>{
  const f=closeSettlement({navigate:false});f.close();expect(f.back).toHaveBeenCalledTimes(1);expect(f.selectedClear).toHaveBeenCalledWith(null);expect(f.decisionClear).toHaveBeenCalledWith(null);
 });
 it("calls the guarded main close only when the Dialog actually closes",()=>{
  const close=vi.fn();const change=evaluate(dialogChange(settlementPath,"selectedId"),{closeSelectedDraft:close});change(true);expect(close).not.toHaveBeenCalled();change(false);expect(close).toHaveBeenCalledTimes(1);
 });
});
