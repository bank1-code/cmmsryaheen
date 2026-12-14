import { createHmac } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import {
  dailySessionLifetimeMs,
  isCurrentDailySession,
} from "@shared/daily-session";
import { isOwnerOrAdminRole } from "@shared/restricted-module-policy";

type Operator = {
  id: number;
  openId: string;
  role: string;
  isActive: number | boolean | null;
};
const audience = "cmms-training-entry";
const key = (secret: string) =>
  createHmac("sha256", secret).update(audience).digest();

export function canStartTraining(
  actor: Operator | null | undefined
): actor is Operator {
  return (
    !!actor &&
    (actor.isActive === 1 || actor.isActive === true) &&
    isOwnerOrAdminRole(actor.role)
  );
}

// The grant proves a production operator authorized this training session.
// It cannot authenticate to either app and is independent of training logins.
export async function issueTrainingGrant(actor: Operator, secret: string) {
  if (!canStartTraining(actor)) throw Error("Training access denied");
  const now = Date.now();
  return new SignJWT({ id: actor.id })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(audience)
    .setSubject(actor.openId)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor((now + dailySessionLifetimeMs(now)) / 1000))
    .sign(key(secret));
}
export async function checkTrainingGrant(
  token: string | undefined,
  secret: string,
  readOperator: (openId: string) => Promise<Operator | null | undefined>
) {
  if (!token) return false;
  const claims = await jwtVerify(token, key(secret), {
    algorithms: ["HS256"],
    audience,
  })
    .then(v => v.payload)
    .catch(() => null);
  if (
    !claims?.sub ||
    !Number.isSafeInteger(claims.id) ||
    !isCurrentDailySession(claims.iat, claims.exp)
  )
    return false;
  const actor = await readOperator(claims.sub);
  return (
    canStartTraining(actor) &&
    actor.id === claims.id &&
    actor.openId === claims.sub
  );
}
