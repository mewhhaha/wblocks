import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import { fail, type Fails } from "@mewhhaha/typeclasses/except";
import {
  Just,
  Nothing,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import type { SystemCapability } from "typeclasses/system";
import {
  create_session,
  delete_user,
  find_session,
  find_session_by_id,
  get_or_create_user,
  get_user,
  hash_secret,
  type IdentityCapability,
  list_pending_user_events,
  mark_event_delivered,
  now,
  publish_user_event,
  purge_expired,
  random_id,
  random_token,
  record_event_attempt,
  replace_session,
  revoke_session,
  revoke_user_sessions,
  set_user_status,
} from "./capabilities.ts";
import {
  type AuthenticationMethod,
  type IssuedSession,
  SESSION_COOKIE_NAME,
  type UserDeletedEvent,
} from "./contracts.ts";
import {
  authentication_timestamp,
  is_recent,
  newest_authentication,
  parse_email,
  principal_from_record,
  type SessionWithUser,
  type StoredSession,
  type UserRecord,
} from "./domain.ts";
import {
  identityAudit,
  identity_audit_output,
  identityPolicy,
} from "./effects.ts";

export type IdentityFailure =
  | readonly ["invalid_identity"]
  | readonly ["not_found"]
  | readonly ["recent_authentication_required"]
  | readonly ["unauthenticated"]
  | readonly ["user_unavailable"];

export type IdentityRequirements =
  | Fails<IdentityFailure>
  | IdentityCapability
  | SystemCapability
  | Uses<typeof identityAudit>
  | Uses<typeof identityPolicy>;

const IdentityProgram = Program.scope<IdentityRequirements>();

export function complete_email_authentication_program(emailInput: unknown) {
  return IdentityProgram(function* () {
    const parsed = parse_email(emailInput).value();

    if (Invalid.is(parsed)) {
      return yield* fail<IdentityFailure>(["invalid_identity"]);
    }

    const [, email] = parsed;
    const timestamp = yield* now();
    const proposedUserId = yield* random_id();
    const user = yield* get_or_create_user(
      email,
      proposedUserId,
      timestamp,
    );

    return yield* issue_session(user, "email");
  });
}

export function complete_passkey_authentication_program(userId: string) {
  return IdentityProgram(function* () {
    if (!is_uuid(userId)) {
      return yield* fail<IdentityFailure>(["invalid_identity"]);
    }

    const optional_user = yield* get_user(userId);
    const user = optional_user.value();

    if (!Just.is(user)) {
      return yield* fail<IdentityFailure>(["user_unavailable"]);
    }

    const [, stored_user] = user;
    return yield* issue_session(stored_user, "passkey");
  });
}

export function complete_passkey_step_up_program(input: {
  readonly userId: string;
  readonly sessionId: string;
}) {
  return IdentityProgram(function* () {
    if (!is_uuid(input.userId) || !is_uuid(input.sessionId)) {
      return yield* fail<IdentityFailure>(["invalid_identity"]);
    }

    const timestamp = yield* now();
    const optional_current = yield* find_session_by_id(
      input.sessionId,
      input.userId,
      timestamp,
    );
    const current = optional_current.value();

    if (!Just.is(current)) {
      return yield* fail<IdentityFailure>(["user_unavailable"]);
    }

    const [, current_record] = current;
    const replacementId = yield* random_id();
    const replacementToken = yield* random_token();
    const tokenHash = yield* hash_secret(replacementToken);
    const sessionTtlMs = yield* identityPolicy.asks(
      (policy) => policy.sessionTtlMs,
    );
    const replacement: StoredSession = {
      id: replacementId,
      userId: current_record.user.id,
      tokenHash,
      createdAt: timestamp,
      expiresAt: timestamp + sessionTtlMs,
      emailVerifiedAt: current_record.session.emailVerifiedAt,
      passkeyVerifiedAt: timestamp,
    };
    const session = yield* replace_session(
      current_record.session.id,
      current_record.user.id,
      replacement,
      timestamp,
    );

    const session_record = session.value();

    if (!Just.is(session_record)) {
      return yield* fail<IdentityFailure>(["user_unavailable"]);
    }

    const [, replacement_session] = session_record;
    yield* identityAudit.tell(identity_audit_output({
      type: "identity.session_issued",
      userId: current_record.user.id,
      method: "passkey",
    }));

    return issued_session(
      current_record.user,
      replacement_session,
      replacementToken,
    );
  });
}

export function authenticate_session_program(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const record = yield* require_authenticated_record(cookieHeader);
    return principal_from_record(record);
  });
}

export function authenticate_recent_method_program(
  cookieHeader: string | null,
  method: AuthenticationMethod,
) {
  return IdentityProgram(function* () {
    const timestamp = yield* now();
    const record = yield* require_authenticated_record(cookieHeader);
    const recentAuthenticationMs = yield* identityPolicy.asks(
      (policy) => policy.recentAuthenticationMs,
    );

    if (!is_recent(
      authentication_timestamp(record.session, method),
      timestamp,
      recentAuthenticationMs,
    )) {
      return yield* fail<IdentityFailure>(["unauthenticated"]);
    }

    return principal_from_record(record);
  });
}

export function logout_program(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const optionalRecord = yield* authenticate_record(cookieHeader);
    const record = optionalRecord.value();

    if (Nothing.is(record)) {
      return;
    }

    const [, authenticated_record] = record;
    const timestamp = yield* now();
    yield* revoke_session(
      authenticated_record.session.id,
      authenticated_record.user.id,
      timestamp,
    );
  });
}

export function revoke_all_sessions_program(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const record = yield* require_authenticated_record(cookieHeader);

    const timestamp = yield* now();
    yield* revoke_user_sessions(record.user.id, timestamp);
    yield* identityAudit.tell(identity_audit_output({
      type: "identity.sessions_revoked",
      userId: record.user.id,
    }));
  });
}

export function delete_current_user_program(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const record = yield* require_authenticated_record(cookieHeader);

    const timestamp = yield* now();
    const recentAuthenticationMs = yield* identityPolicy.asks(
      (policy) => policy.recentAuthenticationMs,
    );

    if (!is_recent(
      newest_authentication(record.session),
      timestamp,
      recentAuthenticationMs,
    )) {
      return yield* fail<IdentityFailure>(["recent_authentication_required"]);
    }

    const deleted = yield* delete_user_record(record.user, timestamp);

    if (!deleted) {
      return yield* fail<IdentityFailure>(["unauthenticated"]);
    }

    yield* identityAudit.tell(identity_audit_output({
      type: "identity.user_deleted",
      userId: record.user.id,
    }));
  });
}

export function enable_user_program(userId: string) {
  return set_user_status_program(userId, "active");
}

export function disable_user_program(userId: string) {
  return set_user_status_program(userId, "disabled");
}

export function delete_user_by_id_program(userId: string) {
  return IdentityProgram(function* () {
    const optional_user = yield* get_user(userId);
    const user = optional_user.value();

    if (!Just.is(user)) {
      return yield* fail<IdentityFailure>(["not_found"]);
    }

    const [, stored_user] = user;
    const timestamp = yield* now();
    const deleted = yield* delete_user_record(stored_user, timestamp);

    if (!deleted) {
      return yield* fail<IdentityFailure>(["not_found"]);
    }

    yield* identityAudit.tell(identity_audit_output({
      type: "identity.user_deleted",
      userId: stored_user.id,
    }));
  });
}

export function scheduled_maintenance_program() {
  return IdentityProgram(function* () {
    const timestamp = yield* now();
    yield* purge_expired(timestamp);
    yield* dispatch_pending_user_events();
  });
}

function set_user_status_program(
  userId: string,
  status: UserRecord["status"],
) {
  return IdentityProgram(function* () {
    if (!is_uuid(userId)) {
      return yield* fail<IdentityFailure>(["not_found"]);
    }

    const timestamp = yield* now();
    const updated = yield* set_user_status(userId, status, timestamp);

    if (!updated) {
      return yield* fail<IdentityFailure>(["not_found"]);
    }

    yield* identityAudit.tell(identity_audit_output({
      type: "identity.user_status_changed",
      userId,
      status,
    }));
  });
}

function authenticate_record(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const optional_token = session_token_from_cookie(cookieHeader);
    const token = optional_token.value();

    if (!Just.is(token)) {
      return Nothing<SessionWithUser>();
    }

    const [, session_token] = token;
    const tokenHash = yield* hash_secret(session_token);
    const timestamp = yield* now();
    return yield* find_session(tokenHash, timestamp);
  });
}

function require_authenticated_record(cookieHeader: string | null) {
  return IdentityProgram(function* () {
    const optionalRecord = yield* authenticate_record(cookieHeader);
    const record = optionalRecord.value();

    if (Nothing.is(record)) {
      return yield* fail<IdentityFailure>(["unauthenticated"]);
    }

    const [, authenticated_record] = record;
    return authenticated_record;
  });
}

function issue_session(
  user: UserRecord,
  method: AuthenticationMethod,
) {
  return IdentityProgram(function* () {
    if (user.status !== "active") {
      return yield* fail<IdentityFailure>(["user_unavailable"]);
    }

    const timestamp = yield* now();
    const id = yield* random_id();
    const token = yield* random_token();
    const tokenHash = yield* hash_secret(token);
    const sessionTtlMs = yield* identityPolicy.asks(
      (policy) => policy.sessionTtlMs,
    );
    let emailVerifiedAt: number | null = null;
    let passkeyVerifiedAt: number | null = null;

    if (method === "email") {
      emailVerifiedAt = timestamp;
    }

    if (method === "passkey") {
      passkeyVerifiedAt = timestamp;
    }

    const storedSession: StoredSession = {
      id,
      userId: user.id,
      tokenHash,
      createdAt: timestamp,
      expiresAt: timestamp + sessionTtlMs,
      emailVerifiedAt,
      passkeyVerifiedAt,
    };
    const session = yield* create_session(storedSession);

    const session_record = session.value();

    if (!Just.is(session_record)) {
      return yield* fail<IdentityFailure>(["user_unavailable"]);
    }

    yield* identityAudit.tell(identity_audit_output({
      type: "identity.session_issued",
      userId: user.id,
      method,
    }));
    return issued_session(
      user,
      session_record[1],
      token,
    );
  });
}

function delete_user_record(user: UserRecord, timestamp: number) {
  return IdentityProgram(function* () {
    const eventId = yield* random_id();
    const event: UserDeletedEvent = {
      version: 1,
      eventId,
      type: "user.deleted",
      userId: user.id,
      occurredAt: new Date(timestamp).toISOString(),
    };

    return yield* delete_user(user.id, event, timestamp);
  });
}

function dispatch_pending_user_events() {
  return IdentityProgram(function* () {
    const pending = yield* list_pending_user_events();

    for (const entry of pending) {
      yield* record_event_attempt(entry.event.eventId);
      const delivered = yield* publish_user_event(entry.event);

      if (!delivered) {
        continue;
      }

      const timestamp = yield* now();
      yield* mark_event_delivered(entry.event.eventId, timestamp);
    }
  });
}

function issued_session(
  user: UserRecord,
  session: SessionWithUser["session"],
  token: string,
): IssuedSession {
  return {
    principal: principal_from_record({ user, session }),
    setCookie: session_cookie(token, session.expiresAt),
  };
}

function session_token_from_cookie(
  cookieHeader: string | null,
): MaybeValue<string> {
  if (cookieHeader === null) {
    return Nothing<string>();
  }

  for (const pair of cookieHeader.split(";")) {
    const separator = pair.indexOf("=");

    if (separator === -1) {
      continue;
    }

    if (pair.slice(0, separator).trim() !== SESSION_COOKIE_NAME) {
      continue;
    }

    const token = pair.slice(separator + 1).trim();
    if (is_token(token)) {
      return Just(token);
    }

    return Nothing<string>();
  }

  return Nothing<string>();
}

function session_cookie(token: string, expiresAt: number): string {
  return [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    `Expires=${new Date(expiresAt).toUTCString()}`,
  ].join("; ");
}

function is_token(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

function is_uuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
    .test(value);
}

export function cleared_session_cookie(): string {
  return [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "Max-Age=0",
  ].join("; ");
}
