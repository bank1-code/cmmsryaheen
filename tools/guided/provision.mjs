// One-time provisioning. Only DDL is read from the operating schema.
import mysql from "mysql2/promise";
const url = new URL(process.env.DATABASE_URL);
const source = url.pathname.slice(1);
if (!/^[a-z0-9_]{1,54}$/i.test(source) || source.endsWith("_guided"))
  throw Error("Invalid source");
const target = source + "_guided";
url.search = "";
const db = await mysql.createConnection({
  uri: url.href,
  ssl: { rejectUnauthorized: true },
});
const rows = async q => (await db.query(q))[0];
const ident = mysql.escapeId;
try {
  if ((await rows("SELECT DATABASE() db"))[0].db !== source)
    throw Error("Wrong database");
  const tables = (
    await rows("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")
  )
    .map(t => String(Object.values(t)[0]))
    .filter(t => !/^_|backup_|legacy_orphans|^guided_/.test(t));
  if (
    !["users", "tickets", "sites", "sections", "assets"].every(k =>
      tables.includes(k)
    )
  )
    throw Error("Incomplete schema");
  const definitions = [];
  for (const t of tables) {
    const ddl = (await rows("SHOW CREATE TABLE " + ident(t)))[0][
      "Create Table"
    ].replace(/ AUTO_INCREMENT=\d+/g, "");
    if (/REFERENCES\s+[`\w]+\s*\./i.test(ddl))
      throw Error("Qualified reference in " + t);
    definitions.push(ddl);
  }
  // Never reuse an existing database or discard existing progress.
  await rows(
    "CREATE DATABASE " +
      ident(target) +
      " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
  );
  await rows("USE " + ident(target));
  if ((await rows("SELECT DATABASE() db"))[0].db !== target)
    throw Error("Wrong training database");
  await rows("SET FOREIGN_KEY_CHECKS=0");
  for (const ddl of definitions) await rows(ddl);
  await rows("SET FOREIGN_KEY_CHECKS=1");
  const missing = await rows(
    "SELECT k.table_name FROM information_schema.key_column_usage k LEFT JOIN information_schema.tables t ON t.table_schema=database() AND t.table_name=k.referenced_table_name WHERE k.table_schema=database() AND k.referenced_table_name IS NOT NULL AND (k.referenced_table_schema<>database() OR t.table_name IS NULL)"
  );
  if (missing.length) throw Error("Unresolved references");
  await rows(
    "INSERT INTO center_categories(name,systemKey) VALUES ('تقنية المعلومات','it')"
  );
  await rows(
    "CREATE TABLE guided_course (id INT PRIMARY KEY, generation INT NOT NULL DEFAULT 1, anchors JSON NOT NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)"
  );
  await rows("INSERT INTO guided_course(id,anchors) VALUES (1,'{}')");
  console.log({ target, tables: tables.length, ready: true });
} finally {
  await db.end();
}
