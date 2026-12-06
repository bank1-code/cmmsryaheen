import { COOKIE_NAME } from "@shared/const";
import { dailySessionLifetimeMs } from "../../shared/daily-session";
import type { Express, Request, Response } from "express";
import * as db from "./db";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";
import { assertConstructionRoleActive, isRetiredConstructionRoleError } from "./authz/construction-retirement";

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");

    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);

      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }

      const existingUser = await db.getUserByOpenId(userInfo.openId);
      assertConstructionRoleActive(existingUser?.role);
      await db.upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: new Date(),
      });

      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: dailySessionLifetimeMs(),
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: dailySessionLifetimeMs() });
      if (process.env.SYSTEM_USAGE_TRACKING_ENABLED === "true") {
        void db.getUserByOpenId(userInfo.openId)
          .then(async user => {
            if (user) {
              const recorder = await import("../services/system-usage/recorder");
              await recorder.recordSystemUsageLogin(user);
            }
          })
          .catch(() => console.warn("[System usage] OAuth sign-in tracking unavailable"));
      }

      res.redirect(302, "/");
    } catch (error) {
      if (isRetiredConstructionRoleError(error)) {
        res.status(403).json({ error: error.message });
        return;
      }
      console.error("[OAuth] Callback failed", error);
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}
