import {
  FieldValidation,
  type FieldIssue as ValidationFieldIssue,
} from "typeclasses/validation";
import {
  type ValidationValue,
} from "@mewhhaha/typeclasses/validation";
import type { OriginPolicy } from "typeclasses/http";
import type {
  AuthenticationMethod,
  Principal,
  Session,
  User,
  UserDeletedEvent,
} from "./contracts.ts";

export const RECENT_AUTHENTICATION_MS = 10 * 60 * 1_000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

export type IdentityConfig = {
  readonly publicOrigin: OriginPolicy;
};

export type UserStatus = "active" | "disabled";

export type UserRecord = {
  readonly id: string;
  readonly email: string;
  readonly status: UserStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type SessionRecord = {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly emailVerifiedAt: number | null;
  readonly passkeyVerifiedAt: number | null;
  readonly revokedAt: number | null;
};

export type StoredSession = {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly emailVerifiedAt: number | null;
  readonly passkeyVerifiedAt: number | null;
};

export type SessionWithUser = {
  readonly session: SessionRecord;
  readonly user: UserRecord;
};

export type PendingUserEvent = {
  readonly event: UserDeletedEvent;
  readonly attempts: number;
};

export type FieldIssue = ValidationFieldIssue;

export function parse_email(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([
      { field: "email", message: "email must be a string" },
    ]);
  }

  const email = value.trim();

  if (email.length === 0) {
    return FieldValidation.Invalid([
      { field: "email", message: "email must not be empty" },
    ]);
  }

  if (email.length > 254) {
    return FieldValidation.Invalid([
      { field: "email", message: "email must be at most 254 characters" },
    ]);
  }

  if (/[\s\u0000-\u001f\u007f]/u.test(email)) {
    return FieldValidation.Invalid([
      { field: "email", message: "email contains unsupported characters" },
    ]);
  }

  const separator = email.lastIndexOf("@");
  const localPart = email.slice(0, separator);
  const domain = email.slice(separator + 1);

  if (
    separator <= 0 ||
    localPart.includes("@") ||
    localPart.length > 64 ||
    domain.length === 0 ||
    !domain.includes(".") ||
    domain.startsWith(".") ||
    domain.endsWith(".")
  ) {
    return FieldValidation.Invalid([
      { field: "email", message: "email must be a valid address" },
    ]);
  }

  return FieldValidation.Valid(`${localPart}@${domain.toLowerCase()}`);
}

export function principal_from_record(value: SessionWithUser): Principal {
  const user: User = {
    id: value.user.id,
    email: value.user.email,
    createdAt: new Date(value.user.createdAt).toISOString(),
    updatedAt: new Date(value.user.updatedAt).toISOString(),
  };
  const session: Session = {
    id: value.session.id,
    expiresAt: new Date(value.session.expiresAt).toISOString(),
    emailVerifiedAt: to_optional_iso(value.session.emailVerifiedAt),
    passkeyVerifiedAt: to_optional_iso(value.session.passkeyVerifiedAt),
  };

  return { user, session };
}

export function authentication_timestamp(
  session: SessionRecord,
  method: AuthenticationMethod,
): number | null {
  if (method === "email") {
    return session.emailVerifiedAt;
  }

  return session.passkeyVerifiedAt;
}

export function is_recent(
  timestamp: number | null,
  now: number,
  recentAuthenticationMs = RECENT_AUTHENTICATION_MS,
): boolean {
  return timestamp !== null && now - timestamp <= recentAuthenticationMs;
}

export function newest_authentication(
  session: SessionRecord,
): number | null {
  if (session.emailVerifiedAt === null) {
    return session.passkeyVerifiedAt;
  }

  if (session.passkeyVerifiedAt === null) {
    return session.emailVerifiedAt;
  }

  return Math.max(session.emailVerifiedAt, session.passkeyVerifiedAt);
}

function to_optional_iso(timestamp: number | null): string | null {
  if (timestamp === null) {
    return null;
  }

  return new Date(timestamp).toISOString();
}
