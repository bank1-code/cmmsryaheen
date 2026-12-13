import express, { type Express, type Request, type Response } from "express";
import { workerData } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { ENV } from "../_core/env";
import { databaseConnectionOptions } from "../_core/db/connection-config";
import { sdk, isSessionAuthenticationError } from "../_core/sdk";
import {
  roles,
  phases,
  examples,
  cases,
  setup,
  ticket,
  countStock,
  type Query,
  type Row,
  type Role,
  type Step,
} from "./course";

let pool: mysql.Pool;
export async function assertTrainingDatabase() {
  const path = new URL(ENV.databaseUrl).pathname;
  if (!workerData?.guided || !/^\/[a-z0-9_]+_guided$/i.test(path))
    throw Error("Not a training database");
  pool = mysql.createPool({
    ...databaseConnectionOptions(ENV.databaseUrl, ENV.databaseSslMode),
    connectionLimit: 3,
  });
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT DATABASE() db FROM guided_course WHERE id=1"
  );
  if (rows[0]?.db !== path.slice(1)) throw Error("Missing training marker");
}

const required: Role[][] = [
  ["purchase_manager", "maintenance_manager", "technician"],
  ["warehouse", "delegate_manager", "accountant", "senior_management"],
  ["gate_security"],
  ["it_manager", "it_member"],
];
export async function resolveStep(get: Query, ids: Row) {
  let phase = 0,
    action: Step | undefined;
  for (let index = 0; index < cases.length; index++) {
    const scenario = cases[index];
    if (ids["completed" + scenario]) continue;
    phase = index === 0 ? 0 : index + 1;
    const accounts = required.slice(0, index + 1).flat();
    if (!ids["ready" + scenario]) {
      action = await setup(get, ids, accounts);
      if (action) break;
      ids["ready" + scenario] = true;
    }
    phase = index + 1;
    action = await ticket(get, ids, scenario);
    if (action) break;
    ids["completed" + scenario] = true;
  }
  if (!action) {
    phase = 5;
    action = await countStock(get, ids);
  }
  return { phase, action };
}

async function locked<T>(
  work: (db: mysql.PoolConnection, get: Query, ids: Row) => Promise<T>
) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const get: Query = async (q, values = []) =>
      (await db.query<mysql.RowDataPacket[]>(q, values))[0][0];
    const current = await get(
      "SELECT generation,anchors FROM guided_course WHERE id=1 FOR UPDATE"
    );
    if (!current) throw Error("No course");
    const data =
      typeof current.anchors === "string"
        ? JSON.parse(current.anchors)
        : current.anchors;
    const ids = { ...data, generation: current.generation };
    const before = JSON.stringify(ids);
    const result = await work(db, get, ids);
    if (before !== JSON.stringify(ids))
      await db.query(
        "UPDATE guided_course SET anchors=?,generation=? WHERE id=1",
        [JSON.stringify(ids), ids.generation]
      );
    await db.commit();
    return result;
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}

export async function reportLoaded(userId: number) {
  if (!workerData?.guided) return;
  await locked(async (_, __, ids) => {
    if (ids.awaitReport && ids.reporter === userId) ids.report = true;
  });
}

async function state(actor: { role: string; id: number }) {
  return locked(async (_, get, ids) => {
    const { phase, action } = await resolveStep(get, ids);
    const admin = actor.role === "admin";
    const scenario = cases[phase - 1];
    const common = {
      phase,
      phases,
      generation: ids.generation,
      admin,
      completed: cases.filter(c => ids["completed" + c]),
    };
    if (!action) return { ...common, done: true };
    const target =
      action.userId ||
      (action.role === "admin"
        ? actor.role === "admin"
          ? actor.id
          : (
              await get(
                "SELECT id FROM users WHERE role='admin' AND isActive=1 ORDER BY id LIMIT 1"
              )
            )?.id
        : ids[action.role]);
    const account = await get(
      "SELECT id,username,role FROM users WHERE id=? AND isActive=1",
      [target ?? null]
    );
    const matches = actor.id === account?.id && actor.role === account?.role;
    const role = roles[(account?.role || action.role) as Role];
    const digest =
      phase + "-" + action.title + "-" + (target || 0) + "-" + ids.generation;
    const report = action.focus === "report";
    if (report) {
      ids.awaitReport = true;
      ids.reporter = target;
    }
    if (!account)
      return {
        ...common,
        digest,
        role: roles.admin,
        username: "demo-admin",
        switchUser: !admin,
        action: admin
          ? {
              title: "راجع الحسابات",
              body: "الحساب المطلوب غير نشط. أعد تفعيله أو ابدأ دورة جديدة بعد تصحيح الحسابات.",
              path: "/users",
            }
          : undefined,
      };
    return {
      ...common,
      digest,
      role,
      username: account.username,
      switchUser: !matches,
      action: matches ? action : undefined,
      example:
        matches && action.path === "/tickets/new"
          ? {
              title: ids.code + " " + examples[scenario],
              place: ids.place,
              asset: ids.asset,
              branch: ids.branch,
              center: scenario === "IT" ? ids.itCategory : ids.center,
              category: scenario === "IT" ? "تقنية المعلومات" : ids.category,
            }
          : undefined,
    };
  });
}

export function registerCourse(
  app: Express,
  key: string,
  switchMode: (req: Request, res: Response, on: boolean) => void
) {
  app.use("/api/guide", express.json({ limit: "2kb" }));
  app.post("/api/guide/init", async (req, res) => {
    if (req.get("x-guided-init") !== key) return res.sendStatus(403);
    try {
      const password = req.body?.password;
      const created = await locked(async (db, get, ids) => {
        if (await get("SELECT id FROM users LIMIT 1")) return true;
        if (
          typeof password !== "string" ||
          password.trim().length < 10 ||
          Buffer.byteLength(password) > 72
        )
          return false;
        const hash = await bcrypt.hash(password, 12);
        const [insert] = await db.query<mysql.ResultSetHeader>(
          "INSERT INTO users(openId,name,username,passwordHash,role,isActive,loginMethod) VALUES (?,'مدير التدريب','demo-admin',?,'admin',1,'local')",
          [randomUUID(), hash]
        );
        ids.admin = insert.insertId;
        return true;
      });
      if (!created)
        return res.status(400).json({
          error:
            "اختر كلمة مرور جديدة لمدير التدريب من ١٠ أحرف على الأقل وبحد أقصى ٧٢ بايت.",
        });
      return switchMode(req, res, true);
    } catch {
      res
        .status(503)
        .json({ error: "تعذرت تهيئة التدريب، لم تتغير جلسة التشغيل." });
    }
  });
  app.post(["/api/guide/progress", "/api/guide/restart"], async (req, res) => {
    try {
      const actor = await sdk.authenticateRequest(req);
      if (!actor?.isActive) return res.sendStatus(403);
      if (req.path.endsWith("/restart")) {
        if (actor.role !== "admin") return res.sendStatus(403);
        await locked(async (_db, _get, ids) => {
          if (ids.generation !== req.body?.generation) return;
          const next = ids.generation + 1;
          for (const k of Object.keys(ids)) delete ids[k];
          ids.generation = next;
        });
      }
      res.json(await state(actor));
    } catch (e) {
      if (isSessionAuthenticationError(e)) return res.sendStatus(401);
      console.warn("[Guided] Progress unavailable", (e as any)?.code);
      res
        .status(503)
        .json({ error: "تعذرت قراءة التقدم. أعد المحاولة دون تكرار الحفظ." });
    }
  });
}
