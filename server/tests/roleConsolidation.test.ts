import {describe,it,expect,vi} from 'vitest';
vi.mock('../_core/db',()=>({}));
vi.mock('../_core/db/client',()=>({getDb:()=>{throw Error('Live DB forbidden')}}));
import {Pmv2SlaService,PMV2_SLA_ROLE_CATALOG} from '../pmv2/monitoring/sla-service';
import {isTicketVisible,canManageTicketWorkflow,canManageTicketItemWorkflow,isRoleDeniedFromTickets} from '../routers/tickets/tickets.access';
import {assertCanReviewPurchaseOrderItems} from '../_core/authz/guard';
import {MAINTENANCE_RESPONSIBLE_DEPARTMENT as DEPT} from '../../shared/roles';
import {ASSIGNABLE_ROLES,canonicalRole,directoryRoleCodes,isAssignableRole,mergedRoleCanReviewOwnRequest} from '../../shared/role-consolidation';
import {canCreateUserRole,businessRpcAllowed} from '../../shared/business-role-policy';
import {canReviewPurchaseItem,canResolvePurchaseItemReviewer} from '../../shared/purchase-item-review';
import {purchaseReviewRecipients} from '../services/purchase-review-routing';
import {canPerformAction,isPOVisible} from '../_core/authz/engine';
import {delegateManagerAssignmentRpcAllowed} from '../../shared/delegate-role';

describe('Consolidated customer roles',()=>{
 it('uses one scheduled-maintenance SLA rule for historical aliases',()=>{
  const service=new Pmv2SlaService();
  expect(PMV2_SLA_ROLE_CATALOG.filter(r=>r.roleKey==='purchase_manager')).toHaveLength(1);
  for(const role of ['purchase_requester','operator','supervisor','purchase_manager']) {
   const rules=new Map([['purchase_manager',{roleKey:'purchase_manager',label:'مدير فرع',slaMinutes:10,reminderMinutes:null,isActive:true,configured:true}]]);
   expect(service.evaluate(role,'2026-12-07T00:00:00Z',rules,new Date('2026-12-07T00:11:00Z')).status).toBe('overdue');
  }
 });
 it('gives the branch manager supervisor ticket scope while keeping IT and retired construction protected',()=>{
  const actor={id:50,role:'purchase_manager'};
  const ticket={id:1,status:'under_inspection',reportedById:99,assignedToId:null,maintenanceResponsibleDepartment:null};
  expect(isRoleDeniedFromTickets(actor.role)).toBe(false);expect(isTicketVisible(actor,ticket)).toBe(true);
  expect(canManageTicketWorkflow(actor,ticket)).toBe(true);
  expect(canManageTicketItemWorkflow(actor,{responsibleDepartment:null})).toBe(true);
  expect(canManageTicketWorkflow(actor,{...ticket,maintenanceResponsibleDepartment:DEPT.IT})).toBe(false);
  expect(canManageTicketWorkflow(actor,{...ticket,maintenanceResponsibleDepartment:DEPT.CONSTRUCTION})).toBe(false);
  expect(isRoleDeniedFromTickets('accountant')).toBe(true);
 });
 it('checks routed review against the fresh parent creator even when the item matches',()=>{
  const actor={id:50,role:'maintenance_manager',isActive:1};
  const items=[{id:1,purchaseOrderId:2,reviewRole:'general_maintenance_manager',status:'pending_review'}];
  expect(()=>assertCanReviewPurchaseOrderItems(actor,{id:2,status:'pending_review',requestedById:51},items)).not.toThrow();
  expect(()=>assertCanReviewPurchaseOrderItems(actor,{id:2,status:'pending_review',requestedById:50},items)).toThrow(/مستخدم آخر/);
 });
 it('grants warehouse package preparation without financial approval or unrestricted user administration',()=>{
  const actor={id:50,role:'warehouse',isActive:1};
  for(const path of ['purchaseOrders.reviewItems','purchasePackages.create','purchasePackages.addOrder','purchasePackages.removeOrder','purchasePackages.delete','purchasePackages.submitPackageBatch']) expect(businessRpcAllowed(actor,'mutation',path),path).toBe(true);
  for(const path of ['purchaseOrders.approveAccounting','purchaseOrders.approveManagement','users.updateRole']) expect(businessRpcAllowed(actor,'mutation',path),path).toBe(false);
 });
 it.each([
  ['general_maintenance_manager','maintenance_manager'],['construction_procurement_manager','maintenance_manager'],
  ['delegate','delegate_manager'],['food_warehouse_manager','warehouse'],['food_warehouse_assistant','warehouse'],
  ['operator','purchase_manager'],['supervisor','purchase_manager'],['purchase_requester','purchase_manager'],
 ])('maps %s to one assignable role %s', (before,after)=>{
  expect(canonicalRole(before)).toBe(after);expect(isAssignableRole(before)).toBe(false);expect(isAssignableRole(after)).toBe(true);
  expect(canCreateUserRole('owner',before)).toBe(false);expect(directoryRoleCodes(before)).toContain(after);
 });
 it('keeps unaffected roles and warehouse account creation restrictions',()=>{
  expect(new Set(ASSIGNABLE_ROLES).size).toBe(15);
  for(const role of ['admin','owner','technician','it_manager','it_member','accountant','senior_management','executive_director','observer','gate_security','user'])expect(canonicalRole(role)).toBe(role);
  expect(canCreateUserRole('warehouse','technician')).toBe(true);expect(canCreateUserRole('warehouse','purchase_manager')).toBe(false);
  expect(isAssignableRole('invented')).toBe(false);
 });
 it.each(['general_maintenance_manager','construction_procurement_manager'])('retains routed %s items without rewriting their evidence',reviewRole=>{
  const actor={id:50,role:'maintenance_manager',isActive:1};const item={reviewRole,status:'pending_review',reviewedAt:null,reviewedById:null};
  expect(canReviewPurchaseItem(actor,item)).toBe(true);expect(canReviewPurchaseItem({...actor,role:'purchase_manager'},item)).toBe(false);
  expect(canReviewPurchaseItem({...actor,isActive:0},item)).toBe(false);expect(canReviewPurchaseItem({...actor,role:'construction_procurement_manager'},item)).toBe(false);
  expect(canResolvePurchaseItemReviewer(actor,{...item,reviewedById:50,status:'pending'})).toBe(true);
  expect(canResolvePurchaseItemReviewer({...actor,id:51},{...item,reviewedById:50,status:'pending'})).toBe(false);
  expect(purchaseReviewRecipients([actor,{id:51,role:'accountant',isActive:1}], [item])).toEqual([actor]);
 });
 it('combines warehouse visibility without exposing unrelated early requests',()=>{
  const ctx={role:'warehouse',userId:1,assistantUserIds:[2,3]};
  expect(isPOVisible(ctx,{id:1,requestedById:2,status:'pending_review'})).toBe(true);
  expect(isPOVisible(ctx,{id:2,requestedById:9,status:'pending_review'})).toBe(false);
  expect(isPOVisible(ctx,{...{id:3,requestedById:9},status:'purchased'})).toBe(true);
  expect(isPOVisible({...ctx,assistantUserIds:[3]},{id:1,requestedById:2,status:'pending_review'})).toBe(false);
 });
 it.each(['maintenance_manager','purchase_manager','warehouse'])('prevents self-review and financial approval for %s',role=>{
  const ctx={role,userId:10,isActive:1};
  expect(canPerformAction('reviewItems',ctx,{status:'pending_review',requestedById:10})).toBe(false);
  expect(canPerformAction('reviewItems',ctx,{status:'pending_review',requestedById:11})).toBe(true);
  expect(mergedRoleCanReviewOwnRequest(role,10,10)).toBe(false);
  expect(canPerformAction('approveAccounting',ctx,{status:'pending_accounting'})).toBe(false);
  expect(canPerformAction('approveManagement',ctx,{status:'pending_management'})).toBe(false);
 });
 it('keeps merged delegate assignment limited to its existing explicit operation',()=>{
  const actor={id:10,role:'delegate_manager',isActive:1};
  expect(delegateManagerAssignmentRpcAllowed(actor,'mutation','purchaseOrders.assignOwnDelegateItem')).toBe(true);
  expect(delegateManagerAssignmentRpcAllowed({...actor,isActive:0},'mutation','purchaseOrders.assignOwnDelegateItem')).toBe(false);
  expect(canPerformAction('approveManagement',{role:actor.role,userId:10},{status:'pending_management'})).toBe(false);
 });
});
