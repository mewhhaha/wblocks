import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { reader } from "@mewhhaha/typeclasses/reader";
import { writer_cell } from "@mewhhaha/typeclasses/writer";
import type { AuthenticationMethod } from "./contracts.ts";
import {
  RECENT_AUTHENTICATION_MS,
  SESSION_TTL_MS,
} from "./domain.ts";

export type IdentityPolicy = {
  readonly recentAuthenticationMs: number;
  readonly sessionTtlMs: number;
};

export const identityPolicy = reader<"identity-policy", IdentityPolicy>();

export const defaultIdentityPolicy: IdentityPolicy = {
  recentAuthenticationMs: RECENT_AUTHENTICATION_MS,
  sessionTtlMs: SESSION_TTL_MS,
};

export type IdentityAuditEvent =
  | {
    readonly type: "identity.session_issued";
    readonly userId: string;
    readonly method: AuthenticationMethod;
  }
  | {
    readonly type: "identity.sessions_revoked";
    readonly userId: string;
  }
  | {
    readonly type: "identity.user_deleted";
    readonly userId: string;
  }
  | {
    readonly type: "identity.user_status_changed";
    readonly userId: string;
    readonly status: "active" | "disabled";
  };

export const identityAudit = writer_cell<
  "identity-audit",
  AsArray,
  IdentityAuditEvent
>();

export function identity_audit_output(
  event: IdentityAuditEvent,
) {
  return ArrayT([event]);
}
