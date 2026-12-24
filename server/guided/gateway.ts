import express, { type Express, type Request, type Response } from "express";
import { Worker, isMainThread, workerData } from "node:worker_threads";
import { request } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { parse } from "cookie";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { sdk } from "../_core/sdk";
import { ENV } from "../_core/env";
import { dailySessionLifetimeMs } from "@shared/daily-session";
import { getUserByOpenId } from "../_core/db/users";
import {
  canStartTraining,
  checkTrainingGrant,
  issueTrainingGrant,
} from "./access";
import { registerCourse } from "./progress";

export const trainingWorker = !isMainThread && workerData?.guided === true;
const mode = "cmms_training";
const grantName = "cmms_training_access";
const active = (req: Request) => parse(req.headers.cookie || "")[mode] === "1";
const failure = (res: Response) =>
  res.status(503).json({
    error: "تعذر الاتصال ببيئة التدريب. لم يتم تحويل الطلب إلى التشغيل.",
  });

function trainingEnvironment() {
  const database = new URL(ENV.databaseUrl);
  if (
    !/^\/[a-z0-9_]{1,54}$/i.test(database.pathname) ||
    database.pathname.endsWith("_guided")
  )
    throw Error("Invalid operating database");
  database.search = "";
  database.pathname += "_guided";
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      v &&
      /^(S3_(ENDPOINT|REGION|ACCESS_KEY|SECRET_KEY|BUCKET)|DATABASE_SSL_MODE|CATALOG_ENABLED|PATH|SystemRoot|TEMP|TMP|TZ|PUPPETEER_EXECUTABLE_PATH|NODE_EXTRA_CA_CERTS)$/i.test(
        k
      )
    )
      env[k] = v;
  }
  return {
    ...env,
    NODE_ENV: "production",
    WEB_PUSH_ENABLED: "false",
    DOTENV_CONFIG_PATH: "__no_training_dotenv__",
    DATABASE_URL: database.toString(),
    JWT_SECRET: createHmac("sha256", ENV.cookieSecret)
      .update("guided-v1")
      .digest("hex"),
    OWNER_OPEN_ID: "guided-no-owner",
    VITE_APP_ID: "cmms-training",
    OAUTH_SERVER_URL: "https://invalid.invalid",
    BACKGROUND_JOBS_ENABLED: "false",
  };
}

// A separate module graph keeps pools, caches, sessions and background services apart.
let backend: Promise<{ port: number; key: string }> | undefined;
function startBackend() {
  if (backend) return backend;
  const key = randomUUID();
  const child = new Worker(new URL(import.meta.url), {
    env: trainingEnvironment(),
    workerData: { guided: true, key },
  });
  const ready = new Promise<{ port: number; key: string }>(
    (resolve, reject) => {
      const timer = setTimeout(() => {
        reject(Error("Training unavailable"));
        void child.terminate();
      }, 30000);
      child.once("message", port => {
        clearTimeout(timer);
        resolve({ port, key });
      });
      child.on("error", () => {
        clearTimeout(timer);
        reject(Error("Training worker unavailable"));
      });
      child.once("exit", () => {
        clearTimeout(timer);
        backend = undefined;
        reject(Error("Training stopped"));
      });
    }
  );
  backend = ready;
  return ready;
}
async function forward(req: Request, res: Response, grant?: string) {
  try {
    const { port, key } = await startBackend();
    const headers = {
      ...req.headers,
      connection: "close",
      "x-forwarded-for": req.ip,
      "x-guided-key": key,
      "x-guided-init": grant ? key : "",
    };
    const upstream = request(
      {
        host: "127.0.0.1",
        port,
        path: req.originalUrl,
        method: req.method,
        headers,
      },
      response => {
        if (res.destroyed) return response.destroy();
        res.status(response.statusCode || 502);
        for (const [k, v] of Object.entries(response.headers))
          if (
            v !== undefined &&
            !["connection", "transfer-encoding"].includes(k)
          )
            res.setHeader(k, v);
        if (grant && response.statusCode === 200)
          res.cookie(grantName, grant, {
            ...getSessionCookieOptions(req),
            httpOnly: true,
            maxAge: dailySessionLifetimeMs(),
          });
        response.on("error", () => res.destroy());
        response.pipe(res);
      }
    );
    upstream.on("error", () => {
      if (!res.headersSent) failure(res);
      else res.destroy();
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  } catch {
    failure(res);
  }
}

export function switchMode(req: Request, res: Response, on: boolean) {
  const options = getSessionCookieOptions(req);
  res.clearCookie(COOKIE_NAME, options);
  if (!on) res.clearCookie(grantName, options);
  res.cookie(mode, on ? "1" : "0", {
    path: "/",
    sameSite: "strict",
    secure: options.secure,
    maxAge: on ? dailySessionLifetimeMs() : 0,
  });
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true });
}

export function installGateway(app: Express) {
  if (trainingWorker) {
    app.use((req, res, next) => {
      if (req.get("x-guided-key") !== workerData.key)
        return res.sendStatus(403);
      res.setHeader("Cache-Control", "private, no-store");
      next();
    });
    registerCourse(app, workerData.key, switchMode);
    return;
  }
  app.use("/api", (req, res, next) => {
    // Never serve a stale tab's RPC in the opposite workspace.
    const guided = active(req);
    if (
      req.path.startsWith("/trpc") &&
      (req.get("x-cmms-training") === "1") !== guided
    )
      return res
        .status(409)
        .json({ error: "تغير وضع العمل. أعد تحميل الصفحة." });
    if (req.path.startsWith("/guide/")) {
      if (req.method !== "POST" || req.get("x-cmms-guide") !== "1")
        return res.sendStatus(403);
      if (req.path === "/guide/exit") return switchMode(req, res, false);
      if (req.path === "/guide/enter") return res.sendStatus(403);
      if (req.path === "/guide/init" && !guided) {
        void sdk
          .authenticateRequest(req)
          .then(async user => {
            if (!canStartTraining(user)) {
              res.sendStatus(403);
              return;
            }
            await forward(
              req,
              res,
              await issueTrainingGrant(user, ENV.cookieSecret)
            );
          })
          .catch(() => {
            if (!res.headersSent) res.sendStatus(403);
          });
        return;
      }
      if (!guided || !["/guide/progress", "/guide/restart"].includes(req.path))
        return res.sendStatus(403);
    }
    if (!guided) return next();
    if (
      !/^\/(trpc\/|guide\/|media$|upload(?:-url)?$|reports\/|export\/)/.test(
        req.path
      )
    )
      return res.sendStatus(403);
    const token = parse(req.headers.cookie || "")[grantName];
    void checkTrainingGrant(token, ENV.cookieSecret, getUserByOpenId)
      .then(allowed => {
        if (!allowed) {
          res.clearCookie(mode, { path: "/" });
          res.clearCookie(grantName, getSessionCookieOptions(req));
          res.setHeader("x-cmms-training-expired", "1");
          res.sendStatus(403);
          return;
        }
        return forward(req, res);
      })
      .catch(() => {
        if (!res.headersSent) failure(res);
      });
  });
}
