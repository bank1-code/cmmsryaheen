import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { tsImport } from "tsx/esm/api";

const {
  currentTechnician,
  ticketInbox,
  ticketRecipient,
  recordManagementEvent,
} = await tsImport(
  "../services/notifications/ticket-policy.ts",
  import.meta.url
);
const { addedAssignees, TICKET_CREATED, REPAIR_CONFIRMED, TASK_ASSIGNED } =
  await tsImport("../../shared/ticket-notifications.ts", import.meta.url);

// Exercise the actual parameterised MySQL queries locally. SQLite has no row
// locks and spells LEFT(s,n) as substr(s,1,n).
function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,isActive INTEGER);
 INSERT INTO users VALUES(1,'owner',1),(2,'admin',1),(3,'maintenance_manager',1),(4,'general_maintenance_manager',1),(5,'admin',0),(6,'purchase_manager',1),(7,'technician',1),(8,'technician',1),(9,'warehouse',1),(10,'purchase_manager',1);
 CREATE TABLE sites(id INTEGER,name TEXT);
 INSERT INTO sites VALUES(11,'الوسطى');
 CREATE TABLE sections(id INTEGER,name TEXT,siteId INTEGER);
 INSERT INTO sections VALUES(12,'الرياض',11);
 CREATE TABLE tickets(id INTEGER PRIMARY KEY,ticketNumber TEXT,title TEXT,siteId INTEGER,sectionId INTEGER,reportedById INTEGER,parentTicketId INTEGER,status TEXT,sourceTaskId INTEGER,assignedToId INTEGER,assignedTechnicianId INTEGER);
 INSERT INTO tickets VALUES (20,'T-20','عطل',11,12,6,NULL,'pending_triage',NULL,7,8),(21,'T-21','فرعي',11,12,6,20,'closed',44,8,NULL);
 CREATE TABLE notifications(id INTEGER PRIMARY KEY,userId INTEGER,title TEXT,message TEXT,type TEXT,eventKey TEXT,relatedTicketId INTEGER,relatedPoId INTEGER,isRead INTEGER DEFAULT 0);
 CREATE TABLE ticket_items(ticketId INTEGER,assignedToId INTEGER,isLegacySingleItem INTEGER);
 CREATE TABLE ticket_tasks(id INTEGER,ticketId INTEGER,status TEXT,convertedTicketId INTEGER);
 CREATE TABLE ticket_task_assignees(taskId INTEGER,userId INTEGER);
 `);
  const dialect = new MySqlDialect();
  async function execute(q) {
    const query = dialect.sqlToQuery(q);
    const stmt = db.prepare(
      query.sql
        .replace(/ FOR UPDATE/g, "")
        .replaceAll("LEFT(COALESCE(", "substr(COALESCE(")
        .replaceAll(",''),?", ",''),1,?")
    );
    return [stmt.all(...query.params)];
  }
  async function inbox(id) {
    const [rows] = await execute(
      sql`SELECT * FROM notifications WHERE userId=${id} AND ${ticketInbox(id)} ORDER BY id`
    );
    return rows;
  }
  return { db, execute, inbox };
}
test("one message per active manager on creation and actual branch confirmation only", async t => {
  const f = fixture(t);
  const emit = (id, actor, event) => recordManagementEvent(f, id, actor, event);
  assert.deepEqual(await emit(21, 6, TICKET_CREATED), []);
  const created = await emit(20, 6, TICKET_CREATED);
  assert.deepEqual(
    created.map(n => n.userId),
    [1, 2, 3, 4]
  );
  assert.equal(created[0].message, "الوسطى • الرياض • T-20 • عطل");
  assert.deepEqual(await emit(20, 6, TICKET_CREATED), []);
  for (const status of ["repaired", "closed", "requester_confirmed"]) {
    f.db.prepare("UPDATE tickets SET status=?").run(status);
    assert.deepEqual(await emit(20, 1, REPAIR_CONFIRMED), []);
    assert.deepEqual(await emit(20, 10, REPAIR_CONFIRMED), []);
    assert.deepEqual(await emit(21, 6, REPAIR_CONFIRMED), []);
    if (status !== "requester_confirmed")
      assert.deepEqual(await emit(20, 6, REPAIR_CONFIRMED), []);
  }
  f.db.exec("UPDATE tickets SET reportedById=2");
  assert.deepEqual(await emit(20, 2, REPAIR_CONFIRMED), []);
  f.db.exec("UPDATE tickets SET reportedById=6");
  assert.equal((await emit(20, 6, REPAIR_CONFIRMED)).length, 4);
  assert.deepEqual(await emit(20, 6, REPAIR_CONFIRMED), []);
  for (const id of [1, 2, 3, 4])
    assert.deepEqual(
      (await f.inbox(id)).map(n => n.eventKey),
      [TICKET_CREATED, REPAIR_CONFIRMED]
    );
  for (const id of [5, 6, 7, 8, 9, 10]) assert.deepEqual(await f.inbox(id), []);
});
test("inbox and mark-read scope hide historical workflow alerts, retain purchases and warehouse workflows", async t => {
  const f = fixture(t);
  f.db.exec(
    "INSERT INTO notifications(userId,relatedTicketId,relatedPoId) VALUES (2,20,NULL),(2,20,25),(2,NULL,26),(2,NULL,NULL)"
  );
  await f.execute(
    sql`UPDATE notifications SET isRead=1 WHERE userId=2 AND ${ticketInbox(2)}`
  );
  assert.equal((await f.inbox(2)).length, 3);
  assert.equal(
    f.db.prepare("SELECT count(*) c FROM notifications WHERE isRead=1").get().c,
    3
  );
  for (const id of [2, 3, 5, 7, 8, 9])
    await f.execute(
      sql`INSERT INTO notifications(userId,relatedTicketId) SELECT nr.id,20 ${ticketRecipient(id, 20)}`
    );
  assert.deepEqual(
    f.db
      .prepare("SELECT userId FROM notifications WHERE id>4")
      .all()
      .map(x => x.userId),
    [7, 9]
  );
});
test("changing technician removes former visibility including legacy mirror and ignores directory IDs", async t => {
  const f = fixture(t);
  f.db.exec(
    "INSERT INTO ticket_items VALUES (20,7,1);INSERT INTO notifications(userId,relatedTicketId) VALUES(7,20)"
  );
  assert.equal(await currentTechnician(f, 7, 20), true);
  assert.equal(await currentTechnician(f, 8, 20), false);
  assert.equal((await f.inbox(7)).length, 1);
  f.db.exec("UPDATE tickets SET assignedToId=8 WHERE id=20");
  assert.equal(await currentTechnician(f, 7, 20), false);
  assert.equal(await currentTechnician(f, 8, 20), true);
  assert.equal((await f.inbox(7)).length, 0);
  f.db.exec("INSERT INTO ticket_items VALUES(20,7,0)");
  assert.equal(await currentTechnician(f, 7, 20), true);
});
test("exact task, multiple assignees, converted tickets, cancellation and repeated saves", async t => {
  const f = fixture(t);
  assert.deepEqual(addedAssignees([7], [7, 8, 8]), [8]);
  assert.deepEqual(addedAssignees([7, 8], [8, 7]), []);
  f.db.exec(
    "INSERT INTO ticket_tasks VALUES(44,20,'promoted',21),(45,20,'assigned',NULL); INSERT INTO ticket_task_assignees VALUES(44,7),(44,8),(45,7)"
  );
  assert.equal(await currentTechnician(f, 7, 21), true);
  assert.equal(await currentTechnician(f, 8, 20, TASK_ASSIGNED + 45), false);
  f.db
    .prepare(
      "INSERT INTO notifications(userId,eventKey,relatedTicketId) VALUES(7,?,20)"
    )
    .run(TASK_ASSIGNED + 45);
  assert.equal((await f.inbox(7)).length, 1);
  f.db.exec("DELETE FROM ticket_task_assignees WHERE taskId=45");
  assert.equal((await f.inbox(7)).length, 0);
  f.db.exec("UPDATE ticket_tasks SET status='cancelled'");
  assert.equal(await currentTechnician(f, 7, 21), false);
});

test("push subscription field is present in both Drizzle insert and read", async () => {
  const { pushSubscriptions } = await tsImport(
    "../../drizzle/schema.ts",
    import.meta.url
  );
  const { drizzle } = await import("drizzle-orm/mysql2");
  const db = drizzle.mock();
  const stmt = db
    .insert(pushSubscriptions)
    .values({
      userId: 1,
      endpoint: "https://example.invalid/test",
      p256dh: "test-key",
      auth: "dummy",
    })
    .toSQL();
  assert.ok(stmt.params.includes("test-key"));
  assert.equal(pushSubscriptions.p256dh.name, "p256Dh");
  assert.match(db.select().from(pushSubscriptions).toSQL().sql, /p256Dh/);
});
