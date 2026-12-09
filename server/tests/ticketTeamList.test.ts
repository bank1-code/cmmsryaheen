import { createRequire } from "node:module";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ticketTeamListInput } from "../../shared/maintenance-team-tickets/list";
import { businessRpcAllowed } from "../../shared/business-role-policy";
import { technicianRpcAllowed } from "../../shared/technician-policy";
import { TicketTeamAssignmentService } from "../maintenance-team-tickets/assignment/service";
import { createTicketTeamAssignmentRouter } from "../routers/maintenance-teams/assignment.router";
import { router } from "../routers/_shared/procedures";
import { SqlTicketTeamAssignmentRepository } from "../routers/maintenance-teams/assignment.repository";
const media = vi.hoisted(() => ({ read: vi.fn(async (_db: any, _actor: any, _rows: any[]) => new Map()) }));
vi.mock("../maintenance-team-tickets/report-media", () => ({ loadTeamReportMedia: media.read }));
vi.mock("../maintenance-team-tickets/ticket-translations", () => ({ localizeTeamTicketQueue: async (rows: any[]) => rows, queueTeamTicketTranslations: async () => {} }));
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const open: any[] = [];
const actor = (role = "warehouse", id = 7, active = true) => ({ id, role, active });
function fixture(size = 0) {
  const memory = new DatabaseSync(":memory:"); open.push(memory);
  memory.exec(`
    CREATE TABLE ticket_material_executions(id INTEGER PRIMARY KEY,ticketId INTEGER,ticketItemId INTEGER,teamId INTEGER,ticketNumber TEXT,titleSnapshot TEXT,warehouseId INTEGER,stage TEXT,siteId INTEGER,sectionId INTEGER,createdAt TEXT);
    CREATE TABLE maintenance_teams(id INTEGER PRIMARY KEY,name TEXT,isActive INTEGER);
    CREATE TABLE ticket_task_assignees(taskId INTEGER,userId INTEGER);
    CREATE TABLE maintenance_team_members(teamId INTEGER,userId INTEGER,isActive INTEGER);
    CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,isActive INTEGER,name TEXT);
    CREATE TABLE tickets(id INTEGER PRIMARY KEY,ticketNumber TEXT,status TEXT,description TEXT,parentTicketId INTEGER,sourceTaskId INTEGER,maintenanceResponsibleDepartment TEXT,assignedToId INTEGER);
    CREATE TABLE ticket_items(id INTEGER PRIMARY KEY,ticketId INTEGER,responsibleDepartment TEXT);
    CREATE TABLE ticket_tasks(id INTEGER PRIMARY KEY,ticketId INTEGER,convertedTicketId INTEGER);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY,nameAr TEXT);
    CREATE TABLE sites(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE sections(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE ticket_material_actions(id INTEGER PRIMARY KEY,assignmentId INTEGER,actorId INTEGER,kind TEXT,note TEXT,revision INTEGER,operationKey TEXT,createdAt TEXT);
    CREATE TABLE entity_translations(id INTEGER PRIMARY KEY,entityType TEXT,entityId INTEGER,fieldName TEXT,languageCode TEXT,translationStatus TEXT,translatedText TEXT);
    INSERT INTO users VALUES(7,'technician',1,'فني'),(8,'technician',1,'آخر'),(9,'it_manager',1,'تقني');
    INSERT INTO maintenance_teams VALUES(1,'الكهرباء',1),(2,'السباكة',1);
    INSERT INTO maintenance_team_members VALUES(1,7,1),(2,8,1),(1,9,1);
    INSERT INTO warehouses VALUES(1,'المخزن'); INSERT INTO sites VALUES(1,'الملقا'),(2,'موقع آخر');
    INSERT INTO sections VALUES(1,'فودوزو'),(2,'البقالة');
  `);
  const queries: Array<{sql: string; params: any[]}> = [];
  const dialect = new MySqlDialect();
  const db: any = { execute: async (statement: any) => {
    const q = dialect.sqlToQuery(statement); queries.push(q);
    return [memory.prepare(q.sql).all(...q.params), []];
  } };
  const add = (id: number, department = "general", teamId = 1, stage = "action_required", title = "فحص الكهرباء") => {
    const d = "maintenance_report_department_" + department;
    const createdAt = "2026-11-24 09:" + String(Math.floor(id / 60)).padStart(2,'0') + ":" + String(id % 60).padStart(2,'0');
    memory.prepare("INSERT INTO tickets VALUES(?,?, 'assigned', ?,NULL,NULL,?,NULL)").run(id, 'MT-'+id, 'وصف المهمة '+id, d);
    memory.prepare("INSERT INTO ticket_items VALUES(?,?,?)").run(id,id,d);
    memory.prepare("INSERT INTO ticket_material_executions VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,id,id,teamId,'MT-'+id,title,1,stage,teamId,teamId,createdAt);
  };
  const event = (assignmentId: number, revision: number, kind: string, note = JSON.stringify({version:1, visitKey:'visit-'+assignmentId})) =>
    memory.prepare("INSERT INTO ticket_material_actions(assignmentId,actorId,kind,note,revision,operationKey,createdAt) VALUES(?,7,?,?,?,'key','2026-11-24')").run(assignmentId,kind,note,revision);
  for (let id = 1; id <= size; id++) add(id);
  const repository = new SqlTicketTeamAssignmentRepository(async () => ({db,tickets:{} as any}));
  const service = new TicketTeamAssignmentService(repository);
  const list = (input: any = {}, user = actor()) => service.list(user,ticketTeamListInput.parse(input));
  return {memory,queries,add,event,list,repository,service};
}
afterEach(() => { for (const db of open.splice(0)) db.close(); vi.clearAllMocks(); });


describe('named material queue without team membership',()=>{
 it('keeps general tickets in the canonical named-ticket workspace',async()=>{
  const f=fixture(2);expect(await f.list()).toMatchObject({items:[],total:0});expect(f.queries).toHaveLength(0);
 });
 it('scopes queue reads to current assignees and denies missing or foreign parents',async()=>{
  const f=fixture(2);f.memory.exec('UPDATE tickets SET assignedToId=7 WHERE id=1; UPDATE tickets SET assignedToId=8 WHERE id=2');
  expect((await f.repository.queue(actor('technician',7))).map(r=>r.assignmentId)).toEqual([1]);
  expect((await f.repository.queue(actor('technician',8))).map(r=>r.assignmentId)).toEqual([2]);
  f.memory.exec('UPDATE tickets SET assignedToId=8 WHERE id=1');
  expect(await f.repository.queue(actor('technician',7))).toEqual([]);
  f.memory.exec('DELETE FROM ticket_items WHERE id=1');
  expect((await f.repository.queue(actor('technician',8))).map(r=>r.assignmentId)).toEqual([2]);
 });
 it.each(['delegate','delegate_manager','senior_management','observer','operator'])('denies direct execution list access to %s',async role=>{
   const f=fixture();await expect(f.list({},actor(role))).rejects.toMatchObject({code:'FORBIDDEN'});expect(f.queries).toHaveLength(0);
 });
 it('denies inactive technicians before querying',async()=>{
   const f=fixture();await expect(f.list({},actor('technician',7,false))).rejects.toMatchObject({code:'FORBIDDEN'});expect(f.queries).toHaveLength(0);
 });
});
