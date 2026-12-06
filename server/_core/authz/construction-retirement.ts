import { TRPCError } from "@trpc/server";
import { CONSTRUCTION_ROLE_RETIRED_MESSAGE, isRetiredConstructionRole } from "../../../shared/construction-retirement";

/** A deliberate access revocation, never a transient authentication dependency failure. */
export class RetiredConstructionRoleError extends TRPCError {
  constructor() { super({ code: "FORBIDDEN", message: CONSTRUCTION_ROLE_RETIRED_MESSAGE }); }
}

export function assertConstructionRoleActive(role?: string | null): void {
  if (isRetiredConstructionRole(role)) throw new RetiredConstructionRoleError();
}

export function isRetiredConstructionRoleError(error: unknown): error is RetiredConstructionRoleError {
  return error instanceof RetiredConstructionRoleError;
}
