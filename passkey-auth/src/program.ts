import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import { fail, type Fails } from "@mewhhaha/typeclasses/except";
import type { SystemCapability } from "typeclasses/system";
import {
  Just,
  Nothing,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  authenticate_recent_email,
  authenticate_session,
  complete_passkey_authentication,
  complete_passkey_step_up,
  consume_ceremony,
  delete_passkey,
  delete_user_passkeys,
  find_passkey,
  generate_authentication_options,
  generate_registration_options,
  get_or_create_user_handle,
  limit_login_options_authoritative,
  limit_login_options_edge,
  list_passkeys,
  now,
  type PasskeyCapability,
  purge_expired,
  random_id,
  random_user_handle,
  rename_passkey,
  store_ceremony,
  store_passkey,
  update_passkey_usage,
  verify_authentication,
  verify_registration,
} from "./capabilities.ts";
import {
  type Ceremony,
  type Passkey,
  type PasskeyRecord,
} from "./domain.ts";
import {
  passkeyAudit,
  passkey_audit_output,
  passkeyPolicy,
} from "./effects.ts";

export type PasskeyFailure =
  | readonly ["invalid"]
  | readonly ["no_passkeys"]
  | readonly ["not_found"]
  | readonly ["rate_limited"]
  | readonly ["recent_email_required"]
  | readonly ["unauthenticated"];

export type PasskeyRequirements =
  | Fails<PasskeyFailure>
  | PasskeyCapability
  | SystemCapability
  | Uses<typeof passkeyAudit>
  | Uses<typeof passkeyPolicy>;

const PasskeyProgram = Program.scope<PasskeyRequirements>();

export function registration_options_program(cookieHeader: string | null) {
  return PasskeyProgram(function* () {
    const principal = yield* require_recent_email(cookieHeader);

    const timestamp = yield* now();
    const proposedHandle = yield* random_user_handle();
    const userHandle = yield* get_or_create_user_handle(
      principal.user.id,
      proposedHandle,
      timestamp,
    );
    const passkeys = yield* list_passkeys(principal.user.id);
    const options = yield* generate_registration_options({
      principal,
      userHandle,
      passkeys,
    });
    const ceremony = yield* start_ceremony({
      type: "registration",
      challenge: options.challenge,
      userId: principal.user.id,
      sessionId: principal.session.id,
      now: timestamp,
    });
    return { ceremonyId: ceremony.id, options };
  });
}

export function verify_registration_program(input: {
  readonly cookieHeader: string | null;
  readonly ceremonyId: string;
  readonly name: string;
  readonly response: RegistrationResponseJSON;
}) {
  return PasskeyProgram(function* () {
    const principal = yield* require_recent_email(input.cookieHeader);

    const parsed_name = parse_passkey_name(input.name).value();

    if (!Just.is(parsed_name)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, passkey_name] = parsed_name;
    const timestamp = yield* now();
    const optional_ceremony = yield* consume_ceremony({
      id: input.ceremonyId,
      type: "registration",
      userId: principal.user.id,
      sessionId: principal.session.id,
      now: timestamp,
    });
    const ceremony = optional_ceremony.value();

    if (!Just.is(ceremony)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, ceremony_record] = ceremony;
    const optional_passkey = yield* verify_registration({
      response: input.response,
      challenge: ceremony_record.challenge,
    });
    const passkey = optional_passkey.value();

    if (!Just.is(passkey)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, verified_passkey] = passkey;
    const stored = yield* store_passkey({
      userId: principal.user.id,
      name: passkey_name,
      passkey: verified_passkey,
      now: timestamp,
    });

    if (!stored) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.registered",
      userId: principal.user.id,
    }));
    return { principal };
  });
}

export function login_options_program(clientKey: string) {
  return PasskeyProgram(function* () {
    const timestamp = yield* now();
    const global_limit = yield* passkeyPolicy.asks(
      (policy) => policy.globalLoginLimitPerMinute,
    );
    const edge_allowed = yield* limit_login_options_edge(clientKey);

    if (!edge_allowed) {
      return yield* fail<PasskeyFailure>(["rate_limited"]);
    }

    const globally_allowed = yield* limit_login_options_authoritative(
      timestamp,
      global_limit,
    );

    if (!globally_allowed) {
      return yield* fail<PasskeyFailure>(["rate_limited"]);
    }

    const options = yield* generate_authentication_options(
      Nothing<readonly PasskeyRecord[]>(),
    );
    const ceremony = yield* start_ceremony({
      type: "login",
      challenge: options.challenge,
      userId: null,
      sessionId: null,
      now: timestamp,
    });
    return { ceremonyId: ceremony.id, options };
  });
}

export function verify_login_program(input: {
  readonly ceremonyId: string;
  readonly response: AuthenticationResponseJSON;
}) {
  return PasskeyProgram(function* () {
    const timestamp = yield* now();
    const optional_ceremony = yield* consume_ceremony({
      id: input.ceremonyId,
      type: "login",
      userId: null,
      sessionId: null,
      now: timestamp,
    });
    const ceremony = optional_ceremony.value();

    if (!Just.is(ceremony)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, ceremony_record] = ceremony;
    const optional_passkey = yield* find_passkey(input.response.id);
    const passkey = optional_passkey.value();

    if (!Just.is(passkey)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, stored_passkey] = passkey;
    const optional_verification = yield* verify_authentication({
      response: input.response,
      challenge: ceremony_record.challenge,
      passkey: stored_passkey,
    });
    const verification = optional_verification.value();

    if (!Just.is(verification)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, verified_authentication] = verification;
    const updated = yield* update_passkey_usage({
      id: stored_passkey.id,
      previousCounter: stored_passkey.counter,
      counter: verified_authentication.counter,
      deviceType: verified_authentication.deviceType,
      backedUp: verified_authentication.backedUp,
      now: timestamp,
    });

    if (!updated) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const issued = yield* complete_passkey_authentication(stored_passkey.userId);

    if (issued.status !== "issued") {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.authentication_completed",
      userId: stored_passkey.userId,
    }));
    return {
      principal: issued.session.principal,
      setCookie: issued.session.setCookie,
    };
  });
}

export function step_up_options_program(cookieHeader: string | null) {
  return PasskeyProgram(function* () {
    const principal = yield* require_authenticated(cookieHeader);

    const passkeys = yield* list_passkeys(principal.user.id);

    if (passkeys.length === 0) {
      return yield* fail<PasskeyFailure>(["no_passkeys"]);
    }

    const timestamp = yield* now();
    const options = yield* generate_authentication_options(Just(passkeys));
    const ceremony = yield* start_ceremony({
      type: "step_up",
      challenge: options.challenge,
      userId: principal.user.id,
      sessionId: principal.session.id,
      now: timestamp,
    });
    return { ceremonyId: ceremony.id, options };
  });
}

export function verify_step_up_program(input: {
  readonly cookieHeader: string | null;
  readonly ceremonyId: string;
  readonly response: AuthenticationResponseJSON;
}) {
  return PasskeyProgram(function* () {
    const principal = yield* require_authenticated(input.cookieHeader);

    const timestamp = yield* now();
    const optional_ceremony = yield* consume_ceremony({
      id: input.ceremonyId,
      type: "step_up",
      userId: principal.user.id,
      sessionId: principal.session.id,
      now: timestamp,
    });
    const ceremony = optional_ceremony.value();

    if (!Just.is(ceremony)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, ceremony_record] = ceremony;
    const optional_passkey = yield* find_passkey(input.response.id);
    const passkey = optional_passkey.value();

    if (!Just.is(passkey)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, stored_passkey] = passkey;

    if (stored_passkey.userId !== principal.user.id) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const optional_verification = yield* verify_authentication({
      response: input.response,
      challenge: ceremony_record.challenge,
      passkey: stored_passkey,
    });
    const verification = optional_verification.value();

    if (!Just.is(verification)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const [, verified_authentication] = verification;
    const updated = yield* update_passkey_usage({
      id: stored_passkey.id,
      previousCounter: stored_passkey.counter,
      counter: verified_authentication.counter,
      deviceType: verified_authentication.deviceType,
      backedUp: verified_authentication.backedUp,
      now: timestamp,
    });

    if (!updated) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const issued = yield* complete_passkey_step_up({
      userId: principal.user.id,
      sessionId: principal.session.id,
    });

    if (issued.status !== "issued") {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.authentication_completed",
      userId: principal.user.id,
    }));
    return {
      principal: issued.session.principal,
      setCookie: issued.session.setCookie,
    };
  });
}

export function list_passkeys_program(cookieHeader: string | null) {
  return PasskeyProgram(function* () {
    const principal = yield* require_authenticated(cookieHeader);

    const passkeys = yield* list_passkeys(principal.user.id);
    return passkeys.map((passkey) => ({
        id: passkey.id,
        name: passkey.name,
        transports: passkey.transports,
        deviceType: passkey.deviceType,
        backedUp: passkey.backedUp,
        createdAt: new Date(passkey.createdAt).toISOString(),
        lastUsedAt: passkey_last_used_at(passkey.lastUsedAt),
      }));
  });
}

export function rename_passkey_program(input: {
  readonly cookieHeader: string | null;
  readonly id: string;
  readonly name: string;
}) {
  return PasskeyProgram(function* () {
    const principal = yield* require_authenticated(input.cookieHeader);

    const parsed_name = parse_passkey_name(input.name).value();

    if (!Just.is(parsed_name)) {
      return yield* fail<PasskeyFailure>(["invalid"]);
    }

    const updated = yield* rename_passkey(
      input.id,
      principal.user.id,
      parsed_name[1],
    );

    if (!updated) {
      return yield* fail<PasskeyFailure>(["not_found"]);
    }

    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.renamed",
      passkeyId: input.id,
      userId: principal.user.id,
    }));
  });
}

export function delete_passkey_program(input: {
  readonly cookieHeader: string | null;
  readonly id: string;
}) {
  return PasskeyProgram(function* () {
    const principal = yield* require_authenticated(input.cookieHeader);

    const deleted = yield* delete_passkey(
      input.id,
      principal.user.id,
    );

    if (!deleted) {
      return yield* fail<PasskeyFailure>(["not_found"]);
    }

    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.deleted",
      passkeyId: input.id,
      userId: principal.user.id,
    }));
  });
}

export function scheduled_maintenance_program() {
  return PasskeyProgram(function* () {
    const timestamp = yield* now();
    yield* purge_expired(timestamp);
  });
}

export function delete_user_passkeys_program(userId: string) {
  return PasskeyProgram(function* () {
    yield* delete_user_passkeys(userId);
  });
}

function new_ceremony(
  input: Omit<Ceremony, "createdAt" | "expiresAt"> & {
    readonly now: number;
    readonly ttlMs: number;
  },
): Ceremony {
  return {
    id: input.id,
    type: input.type,
    challenge: input.challenge,
    userId: input.userId,
    sessionId: input.sessionId,
    createdAt: input.now,
    expiresAt: input.now + input.ttlMs,
  };
}

function start_ceremony(
  input: Omit<Ceremony, "id" | "createdAt" | "expiresAt"> & {
    readonly now: number;
  },
) {
  return PasskeyProgram(function* () {
    const id = yield* random_id();
    const ttlMs = yield* passkeyPolicy.asks((policy) => policy.ceremonyTtlMs);
    const ceremony = new_ceremony({ ...input, id, ttlMs });

    yield* store_ceremony(ceremony);
    yield* passkeyAudit.tell(passkey_audit_output({
      type: "passkey.ceremony_started",
      ceremonyId: ceremony.id,
      ceremonyType: ceremony.type,
    }));

    return ceremony;
  });
}

function parse_passkey_name(value: string): MaybeValue<string> {
  const name = value.trim();

  if (name.length >= 1 && name.length <= 64) {
    return Just(name);
  }

  return Nothing<string>();
}

function require_authenticated(cookieHeader: string | null) {
  return PasskeyProgram(function* () {
    const authentication = yield* authenticate_session(cookieHeader);

    if (authentication.status === "unauthenticated") {
      return yield* fail<PasskeyFailure>(["unauthenticated"]);
    }

    return authentication.principal;
  });
}

function require_recent_email(cookieHeader: string | null) {
  return PasskeyProgram(function* () {
    const authentication = yield* authenticate_recent_email(cookieHeader);

    if (authentication.status === "authenticated") {
      return authentication.principal;
    }

    const current = yield* authenticate_session(cookieHeader);

    if (current.status === "authenticated") {
      return yield* fail<PasskeyFailure>(["recent_email_required"]);
    }

    return yield* fail<PasskeyFailure>(["unauthenticated"]);
  });
}

function passkey_last_used_at(timestamp: number | null): string | null {
  if (timestamp === null) {
    return null;
  }

  return new Date(timestamp).toISOString();
}

export type { Passkey };
