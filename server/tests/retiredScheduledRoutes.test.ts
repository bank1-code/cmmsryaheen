import {describe,it,expect} from "vitest";
import {canRoleAccessPath} from "../../shared/roles";
import {technicianRpcAllowed,TECHNICIAN_WORKSPACE_PATH} from "../../shared/technician-policy";
describe("retired team and scheduled module navigation",()=>{
 it.each(["owner","admin","technician","warehouse","it_manager","it_member","maintenance_manager","senior_management"])("denies retired pages for %s",role=>{
  for(const path of ["/maintenance-teams","/scheduled-maintenance","/scheduled-maintenance/my-tasks","/scheduled-maintenance/warehouse","/scheduled-maintenance/reports"])
   expect(canRoleAccessPath(role,path)).toBe(false);
 });
 it("keeps the material queue scoped to warehouse and oversight roles",()=>{
  for(const role of ["owner","admin","warehouse","senior_management"])expect(canRoleAccessPath(role,"/warehouse/requests")).toBe(true);
  for(const role of ["technician","it_member","delegate_manager","purchase_manager"])expect(canRoleAccessPath(role,"/warehouse/requests")).toBe(false);
 });
 it("keeps the technician workspace and named-material APIs without scheduled capabilities",()=>{
  const user={id:3,role:"technician",isActive:1};
  expect(TECHNICIAN_WORKSPACE_PATH).toBe("/maintenance-team-tickets");
  expect(canRoleAccessPath(user.role,TECHNICIAN_WORKSPACE_PATH)).toBe(true);
  expect(technicianRpcAllowed(user,"mutation","tickets.requestExecutionMaterials")).toBe(true);
  expect(technicianRpcAllowed(user,"query","tickets.materialAssignment")).toBe(true);
  expect(technicianRpcAllowed(user,"query","pmv2.technician.workspace")).toBe(false);
  expect(technicianRpcAllowed(user,"mutation","pmv2.technician.startItem")).toBe(false);
 });
});
