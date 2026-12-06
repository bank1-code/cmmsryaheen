import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { isSessionAuthenticationError, sdk } from "./sdk";
import { isRetiredConstructionRoleError } from "./authz/construction-retirement";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** Original authenticated identity; never sourced from a request body. */
  authenticatedUser?: User | null;
  authFailure?: "dependency" | "retired_role" | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  let authFailure: TrpcContext["authFailure"] = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    if (isRetiredConstructionRoleError(error)) {
      authFailure = "retired_role";
    } else if (isSessionAuthenticationError(error)) {
      // Authentication is optional for public procedures. A missing/invalid
      // session remains a normal anonymous context.
      user = null;
    } else {
      // Do not collapse a DB/OAuth dependency failure into "logged out".
      // Protected procedures and auth.me can surface a retryable server error.
      console.error("[Auth] Authentication dependency failure", error);
      authFailure = "dependency";
    }
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
    authFailure,
  };
}
