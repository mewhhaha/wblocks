import {
  create_email_auth_client,
  type EmailAuthClient,
} from "@blocks/email-auth/client";
import {
  create_identity_client,
  type IdentityClient,
} from "@blocks/identity/client";
import type { Principal } from "@blocks/identity/contracts";
import {
  create_passkey_client,
  type Passkey,
  type PasskeyClient,
} from "@blocks/passkey-auth/client";
import {
  Left,
  Right,
  type EitherValue,
} from "@mewhhaha/typeclasses/either";
import { from_fn, type TaskValue } from "@mewhhaha/typeclasses/task";
import { Do } from "@mewhhaha/typeclasses/typeclasses";

export type AuthSnapshot = {
  readonly principal: Principal;
  readonly passkeys: readonly Passkey[];
};

export type AuthDependencies = {
  readonly identity: IdentityClient;
  readonly email: EmailAuthClient;
  readonly passkeys: PasskeyClient;
};

export type EmailCallbackFailure =
  | readonly ["missing_code"]
  | readonly ["invalid_code", string];

export type AuthService = {
  restore_session(): TaskValue<AuthSnapshot | null>;
  request_email_link(email: string): TaskValue<void>;
  verify_email_code(code: string): TaskValue<AuthSnapshot>;
  login_with_passkey(): TaskValue<AuthSnapshot>;
  register_passkey(name: string): TaskValue<AuthSnapshot>;
  step_up_with_passkey(): TaskValue<AuthSnapshot>;
  rename_passkey(
    snapshot: AuthSnapshot,
    id: string,
    name: string,
  ): TaskValue<AuthSnapshot>;
  delete_passkey(
    snapshot: AuthSnapshot,
    id: string,
  ): TaskValue<AuthSnapshot>;
  logout(): TaskValue<void>;
  logout_all(): TaskValue<void>;
  delete_current_user(): TaskValue<void>;
};

export function create_browser_auth_service(): AuthService {
  return create_auth_service({
    identity: create_identity_client(),
    email: create_email_auth_client(),
    passkeys: create_passkey_client(),
  });
}

export function create_auth_service(
  dependencies: AuthDependencies,
): AuthService {
  return {
    restore_session() {
      return Do(function* () {
        const principal = yield* from_fn(() =>
          dependencies.identity.get_session()
        );

        if (principal === null) {
          return null;
        }

        return yield* load_snapshot(dependencies.passkeys, principal);
      });
    },

    request_email_link(email) {
      return from_fn(() => dependencies.email.request_email_link(email));
    },

    verify_email_code(code) {
      return Do(function* () {
        const principal = yield* from_fn(() =>
          dependencies.email.verify_email_code(code)
        );
        return yield* load_snapshot(dependencies.passkeys, principal);
      });
    },

    login_with_passkey() {
      return Do(function* () {
        const principal = yield* from_fn(() => dependencies.passkeys.login());
        return yield* load_snapshot(dependencies.passkeys, principal);
      });
    },

    register_passkey(name) {
      return Do(function* () {
        const principal = yield* from_fn(() =>
          dependencies.passkeys.register(name)
        );
        return yield* load_snapshot(dependencies.passkeys, principal);
      });
    },

    step_up_with_passkey() {
      return Do(function* () {
        const principal = yield* from_fn(() =>
          dependencies.passkeys.step_up()
        );
        return yield* load_snapshot(dependencies.passkeys, principal);
      });
    },

    rename_passkey(snapshot, id, name) {
      return Do(function* () {
        yield* from_fn(() => dependencies.passkeys.rename(id, name));
        return yield* load_snapshot(
          dependencies.passkeys,
          snapshot.principal,
        );
      });
    },

    delete_passkey(snapshot, id) {
      return Do(function* () {
        yield* from_fn(() => dependencies.passkeys.delete(id));
        return yield* load_snapshot(
          dependencies.passkeys,
          snapshot.principal,
        );
      });
    },

    logout() {
      return from_fn(() => dependencies.identity.logout());
    },

    logout_all() {
      return from_fn(() => dependencies.identity.logout_all());
    },

    delete_current_user() {
      return from_fn(() => dependencies.identity.delete_current_user());
    },
  };
}

export function parse_email_callback(
  hash: string,
): EitherValue<EmailCallbackFailure, string> {
  let query = hash;

  if (query.startsWith("#")) {
    query = query.slice(1);
  }

  const code = new URLSearchParams(query).get("code");

  if (code === null || code.length === 0) {
    return Left<EmailCallbackFailure, string>(["missing_code"]);
  }

  if (!/^[A-Za-z0-9_-]{43}$/u.test(code)) {
    return Left<EmailCallbackFailure, string>(["invalid_code", code]);
  }

  return Right<EmailCallbackFailure, string>(code);
}

function load_snapshot(
  passkeys: PasskeyClient,
  principal: Principal,
): TaskValue<AuthSnapshot> {
  return Do(function* () {
    const enrolled_passkeys = yield* from_fn(() => passkeys.list());
    return { principal, passkeys: enrolled_passkeys };
  });
}
