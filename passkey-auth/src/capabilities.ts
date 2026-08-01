import {
  Effect,
  type Operation,
  type TaggedOperation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import {
  to_nullable,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";
import {
  now,
  random_bytes,
  random_id,
  type RandomBytes,
  type SystemRuntime,
} from "typeclasses/system";
import { from_nullable_task } from "typeclasses/task";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type {
  AuthenticationResult,
  Principal,
  SessionIssueResult,
} from "@blocks/identity/contracts";
import type {
  Ceremony,
  CeremonyType,
  NewPasskey,
  PasskeyRecord,
} from "./domain.ts";

export type PasskeyUsage = {
  readonly counter: number;
  readonly deviceType: PasskeyRecord["deviceType"];
  readonly backedUp: boolean;
};

export type StoredPasskeyInput = {
  readonly userId: string;
  readonly name: string;
  readonly passkey: NewPasskey;
  readonly now: number;
};

export type PasskeyUsageInput = PasskeyUsage & {
  readonly id: string;
  readonly previousCounter: number;
  readonly now: number;
};

export type ConsumeCeremonyInput = {
  readonly id: string;
  readonly type: CeremonyType;
  readonly userId: string | null;
  readonly sessionId: string | null;
  readonly now: number;
};

export type RegistrationOptionsInput = {
  readonly principal: Principal;
  readonly userHandle: Uint8Array<ArrayBuffer>;
  readonly passkeys: readonly PasskeyRecord[];
};

export type RegistrationVerificationInput = {
  readonly response: RegistrationResponseJSON;
  readonly challenge: string;
};

export type AuthenticationVerificationInput = {
  readonly response: AuthenticationResponseJSON;
  readonly challenge: string;
  readonly passkey: PasskeyRecord;
};

export type PasskeyRuntime = SystemRuntime & {
  authenticate_session(
    cookieHeader: string | null,
  ): Promise<AuthenticationResult>;
  authenticate_recent_email(
    cookieHeader: string | null,
  ): Promise<AuthenticationResult>;
  limit_login_options_edge(clientKey: string): Promise<boolean>;
  limit_login_options_authoritative(
    now: number,
    globalLimit: number,
  ): Promise<boolean>;
  complete_passkey_authentication(
    userId: string,
  ): Promise<SessionIssueResult>;
  complete_passkey_step_up(input: {
    readonly userId: string;
    readonly sessionId: string;
  }): Promise<SessionIssueResult>;
  get_or_create_user_handle(
    userId: string,
    proposedHandle: Uint8Array<ArrayBuffer>,
    now: number,
  ): Promise<Uint8Array<ArrayBuffer>>;
  list_passkeys(userId: string): Promise<readonly PasskeyRecord[]>;
  find_passkey(id: string): Promise<PasskeyRecord | null>;
  store_passkey(input: StoredPasskeyInput): Promise<boolean>;
  update_passkey_usage(input: PasskeyUsageInput): Promise<boolean>;
  rename_passkey(
    id: string,
    userId: string,
    name: string,
  ): Promise<boolean>;
  delete_passkey(id: string, userId: string): Promise<boolean>;
  store_ceremony(ceremony: Ceremony): Promise<void>;
  consume_ceremony(input: ConsumeCeremonyInput): Promise<Ceremony | null>;
  generate_registration_options(
    input: RegistrationOptionsInput,
  ): Promise<PublicKeyCredentialCreationOptionsJSON>;
  verify_registration(
    input: RegistrationVerificationInput,
  ): Promise<NewPasskey | null>;
  generate_authentication_options(
    passkeys: readonly PasskeyRecord[] | null,
  ): Promise<PublicKeyCredentialRequestOptionsJSON>;
  verify_authentication(
    input: AuthenticationVerificationInput,
  ): Promise<PasskeyUsage | null>;
  delete_user_passkeys(userId: string): Promise<void>;
  purge_expired(now: number): Promise<void>;
};

type AuthenticateSession =
  & Operation<AuthenticationResult>
  & readonly [
    "passkey.identity.authenticate_session",
    { readonly cookieHeader: string | null },
  ];
type AuthenticateRecentEmail =
  & Operation<AuthenticationResult>
  & readonly [
    "passkey.identity.authenticate_recent_email",
    { readonly cookieHeader: string | null },
  ];
type LimitLoginOptionsEdge =
  & Operation<boolean>
  & readonly [
    "passkey.rate_limit.login_options_edge",
    { readonly clientKey: string },
  ];
type LimitLoginOptionsAuthoritative =
  & Operation<boolean>
  & readonly [
    "passkey.rate_limit.login_options_authoritative",
    { readonly globalLimit: number; readonly now: number },
  ];
type CompletePasskeyAuthentication =
  & Operation<SessionIssueResult>
  & readonly [
    "passkey.identity.complete_authentication",
    { readonly userId: string },
  ];
type CompletePasskeyStepUp =
  & Operation<SessionIssueResult>
  & readonly [
    "passkey.identity.complete_step_up",
    { readonly userId: string; readonly sessionId: string },
  ];
type GetOrCreateUserHandle =
  & Operation<Uint8Array<ArrayBuffer>>
  & readonly [
    "passkey.repository.get_or_create_user_handle",
    {
      readonly userId: string;
      readonly proposedHandle: Uint8Array<ArrayBuffer>;
      readonly now: number;
    },
  ];
type ListPasskeys =
  & Operation<readonly PasskeyRecord[]>
  & readonly [
    "passkey.repository.list_passkeys",
    { readonly userId: string },
  ];
type FindPasskey =
  & Operation<MaybeValue<PasskeyRecord>>
  & readonly ["passkey.repository.find_passkey", { readonly id: string }];
type StorePasskey =
  & Operation<boolean>
  & readonly ["passkey.repository.store_passkey", StoredPasskeyInput];
type UpdatePasskeyUsage =
  & Operation<boolean>
  & readonly ["passkey.repository.update_usage", PasskeyUsageInput];
type RenamePasskey =
  & Operation<boolean>
  & readonly [
    "passkey.repository.rename_passkey",
    {
      readonly id: string;
      readonly userId: string;
      readonly name: string;
    },
  ];
type DeletePasskey =
  & Operation<boolean>
  & readonly [
    "passkey.repository.delete_passkey",
    { readonly id: string; readonly userId: string },
  ];
type StoreCeremony =
  & Operation<void>
  & readonly ["passkey.repository.store_ceremony", Ceremony];
type ConsumeCeremony =
  & Operation<MaybeValue<Ceremony>>
  & readonly ["passkey.repository.consume_ceremony", ConsumeCeremonyInput];
type GenerateRegistrationOptions =
  & Operation<PublicKeyCredentialCreationOptionsJSON>
  & readonly [
    "passkey.webauthn.generate_registration_options",
    RegistrationOptionsInput,
  ];
type VerifyRegistration =
  & Operation<MaybeValue<NewPasskey>>
  & readonly [
    "passkey.webauthn.verify_registration",
    RegistrationVerificationInput,
  ];
type GenerateAuthenticationOptions =
  & Operation<PublicKeyCredentialRequestOptionsJSON>
  & readonly [
    "passkey.webauthn.generate_authentication_options",
    { readonly passkeys: MaybeValue<readonly PasskeyRecord[]> },
  ];
type VerifyAuthentication =
  & Operation<MaybeValue<PasskeyUsage>>
  & readonly [
    "passkey.webauthn.verify_authentication",
    AuthenticationVerificationInput,
  ];
type DeleteUserPasskeys =
  & Operation<void>
  & readonly [
    "passkey.repository.delete_user_passkeys",
    { readonly userId: string },
  ];
type PurgeExpired =
  & Operation<void>
  & readonly [
    "passkey.repository.purge_expired",
    { readonly now: number },
  ];

export type PasskeyCapability =
  | PasskeyIdentityCapability
  | PasskeyRateLimitCapability
  | PasskeyRepositoryCapability
  | PasskeyWebAuthnCapability;

export type PasskeyIdentityCapability =
  | AuthenticateRecentEmail
  | AuthenticateSession
  | CompletePasskeyAuthentication
  | CompletePasskeyStepUp;
export type PasskeyRateLimitCapability =
  | LimitLoginOptionsAuthoritative
  | LimitLoginOptionsEdge;
export type PasskeyRepositoryCapability =
  | ConsumeCeremony
  | DeletePasskey
  | DeleteUserPasskeys
  | FindPasskey
  | GetOrCreateUserHandle
  | ListPasskeys
  | PurgeExpired
  | RenamePasskey
  | StoreCeremony
  | StorePasskey
  | UpdatePasskeyUsage;
export type PasskeyWebAuthnCapability =
  | GenerateAuthenticationOptions
  | GenerateRegistrationOptions
  | VerifyAuthentication
  | VerifyRegistration;

type WithoutPasskeyIdentityCapability<requirements> =
  requirements extends PasskeyIdentityCapability ? never : requirements;
type WithoutPasskeyRateLimitCapability<requirements> =
  requirements extends PasskeyRateLimitCapability ? never : requirements;
type WithoutPasskeyRepositoryCapability<requirements> =
  requirements extends PasskeyRepositoryCapability ? never : requirements;
type WithoutPasskeyWebAuthnCapability<requirements> =
  requirements extends PasskeyWebAuthnCapability ? never : requirements;

export { now, random_id };

export function random_user_handle(): Effect<
  RandomBytes,
  Uint8Array<ArrayBuffer>
> {
  return random_bytes(32);
}

export function authenticate_session(
  cookieHeader: string | null,
): Effect<AuthenticateSession, AuthenticationResult> {
  return Effect.send<AuthenticateSession>([
    "passkey.identity.authenticate_session",
    { cookieHeader },
  ]);
}

export function authenticate_recent_email(
  cookieHeader: string | null,
): Effect<AuthenticateRecentEmail, AuthenticationResult> {
  return Effect.send<AuthenticateRecentEmail>([
    "passkey.identity.authenticate_recent_email",
    { cookieHeader },
  ]);
}

export function limit_login_options_edge(
  clientKey: string,
): Effect<LimitLoginOptionsEdge, boolean> {
  return Effect.send<LimitLoginOptionsEdge>([
    "passkey.rate_limit.login_options_edge",
    { clientKey },
  ]);
}

export function limit_login_options_authoritative(
  timestamp: number,
  globalLimit: number,
): Effect<LimitLoginOptionsAuthoritative, boolean> {
  return Effect.send<LimitLoginOptionsAuthoritative>([
    "passkey.rate_limit.login_options_authoritative",
    { globalLimit, now: timestamp },
  ]);
}

export function complete_passkey_authentication(
  userId: string,
): Effect<CompletePasskeyAuthentication, SessionIssueResult> {
  return Effect.send<CompletePasskeyAuthentication>([
    "passkey.identity.complete_authentication",
    { userId },
  ]);
}

export function complete_passkey_step_up(input: {
  readonly userId: string;
  readonly sessionId: string;
}): Effect<CompletePasskeyStepUp, SessionIssueResult> {
  return Effect.send<CompletePasskeyStepUp>([
    "passkey.identity.complete_step_up",
    input,
  ]);
}

export function get_or_create_user_handle(
  userId: string,
  proposedHandle: Uint8Array<ArrayBuffer>,
  timestamp: number,
): Effect<GetOrCreateUserHandle, Uint8Array<ArrayBuffer>> {
  return Effect.send<GetOrCreateUserHandle>([
    "passkey.repository.get_or_create_user_handle",
    { userId, proposedHandle, now: timestamp },
  ]);
}

export function list_passkeys(
  userId: string,
): Effect<ListPasskeys, readonly PasskeyRecord[]> {
  return Effect.send<ListPasskeys>([
    "passkey.repository.list_passkeys",
    { userId },
  ]);
}

export function find_passkey(
  id: string,
): Effect<FindPasskey, MaybeValue<PasskeyRecord>> {
  return Effect.send<FindPasskey>([
    "passkey.repository.find_passkey",
    { id },
  ]);
}

export function store_passkey(
  input: StoredPasskeyInput,
): Effect<StorePasskey, boolean> {
  return Effect.send<StorePasskey>([
    "passkey.repository.store_passkey",
    input,
  ]);
}

export function update_passkey_usage(
  input: PasskeyUsageInput,
): Effect<UpdatePasskeyUsage, boolean> {
  return Effect.send<UpdatePasskeyUsage>([
    "passkey.repository.update_usage",
    input,
  ]);
}

export function rename_passkey(
  id: string,
  userId: string,
  name: string,
): Effect<RenamePasskey, boolean> {
  return Effect.send<RenamePasskey>([
    "passkey.repository.rename_passkey",
    { id, userId, name },
  ]);
}

export function delete_passkey(
  id: string,
  userId: string,
): Effect<DeletePasskey, boolean> {
  return Effect.send<DeletePasskey>([
    "passkey.repository.delete_passkey",
    { id, userId },
  ]);
}

export function store_ceremony(
  ceremony: Ceremony,
): Effect<StoreCeremony, void> {
  return Effect.send<StoreCeremony>([
    "passkey.repository.store_ceremony",
    ceremony,
  ]);
}

export function consume_ceremony(
  input: ConsumeCeremonyInput,
): Effect<ConsumeCeremony, MaybeValue<Ceremony>> {
  return Effect.send<ConsumeCeremony>([
    "passkey.repository.consume_ceremony",
    input,
  ]);
}

export function generate_registration_options(
  input: RegistrationOptionsInput,
): Effect<
  GenerateRegistrationOptions,
  PublicKeyCredentialCreationOptionsJSON
> {
  return Effect.send<GenerateRegistrationOptions>([
    "passkey.webauthn.generate_registration_options",
    input,
  ]);
}

export function verify_registration(
  input: RegistrationVerificationInput,
): Effect<VerifyRegistration, MaybeValue<NewPasskey>> {
  return Effect.send<VerifyRegistration>([
    "passkey.webauthn.verify_registration",
    input,
  ]);
}

export function generate_authentication_options(
  passkeys: MaybeValue<readonly PasskeyRecord[]>,
): Effect<
  GenerateAuthenticationOptions,
  PublicKeyCredentialRequestOptionsJSON
> {
  return Effect.send<GenerateAuthenticationOptions>([
    "passkey.webauthn.generate_authentication_options",
    { passkeys },
  ]);
}

export function verify_authentication(
  input: AuthenticationVerificationInput,
): Effect<VerifyAuthentication, MaybeValue<PasskeyUsage>> {
  return Effect.send<VerifyAuthentication>([
    "passkey.webauthn.verify_authentication",
    input,
  ]);
}

export function delete_user_passkeys(
  userId: string,
): Effect<DeleteUserPasskeys, void> {
  return Effect.send<DeleteUserPasskeys>([
    "passkey.repository.delete_user_passkeys",
    { userId },
  ]);
}

export function purge_expired(
  timestamp: number,
): Effect<PurgeExpired, void> {
  return Effect.send<PurgeExpired>([
    "passkey.repository.purge_expired",
    { now: timestamp },
  ]);
}

export function run_passkey_identity<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    PasskeyRuntime,
    | "authenticate_recent_email"
    | "authenticate_session"
    | "complete_passkey_authentication"
    | "complete_passkey_step_up"
  >,
): Effect<
  WithoutPasskeyIdentityCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "passkey.identity.authenticate_session": {
      const [, input] = effect[1] as AuthenticateSession;
      return run_as_task(
        effect,
        () => runtime.authenticate_session(input.cookieHeader),
        (program) => run_passkey_identity(program, runtime),
      );
    }
    case "passkey.identity.authenticate_recent_email": {
      const [, input] = effect[1] as AuthenticateRecentEmail;
      return run_as_task(
        effect,
        () => runtime.authenticate_recent_email(input.cookieHeader),
        (program) => run_passkey_identity(program, runtime),
      );
    }
    case "passkey.identity.complete_authentication": {
      const [, input] = effect[1] as CompletePasskeyAuthentication;
      return run_as_task(
        effect,
        () => runtime.complete_passkey_authentication(input.userId),
        (program) => run_passkey_identity(program, runtime),
      );
    }
    case "passkey.identity.complete_step_up": {
      const [, input] = effect[1] as CompletePasskeyStepUp;
      return run_as_task(
        effect,
        () => runtime.complete_passkey_step_up(input),
        (program) => run_passkey_identity(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutPasskeyIdentityCapability<requirements>,
    (value) => run_passkey_identity(effect[2](value), runtime),
  );
}

export function run_passkey_rate_limit<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    PasskeyRuntime,
    "limit_login_options_authoritative" | "limit_login_options_edge"
  >,
): Effect<
  WithoutPasskeyRateLimitCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "passkey.rate_limit.login_options_edge": {
      const [, input] = effect[1] as LimitLoginOptionsEdge;
      return run_as_task(
        effect,
        () => runtime.limit_login_options_edge(input.clientKey),
        (program) => run_passkey_rate_limit(program, runtime),
      );
    }
    case "passkey.rate_limit.login_options_authoritative": {
      const [, input] = effect[1] as LimitLoginOptionsAuthoritative;
      return run_as_task(
        effect,
        () =>
          runtime.limit_login_options_authoritative(
            input.now,
            input.globalLimit,
          ),
        (program) => run_passkey_rate_limit(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutPasskeyRateLimitCapability<requirements>,
    (value) => run_passkey_rate_limit(effect[2](value), runtime),
  );
}

export function run_passkey_repository<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    PasskeyRuntime,
    | "consume_ceremony"
    | "delete_passkey"
    | "delete_user_passkeys"
    | "find_passkey"
    | "get_or_create_user_handle"
    | "list_passkeys"
    | "purge_expired"
    | "rename_passkey"
    | "store_ceremony"
    | "store_passkey"
    | "update_passkey_usage"
  >,
): Effect<
  WithoutPasskeyRepositoryCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "passkey.repository.get_or_create_user_handle": {
      const [, input] = effect[1] as GetOrCreateUserHandle;
      return run_as_task(
        effect,
        () =>
          runtime.get_or_create_user_handle(
            input.userId,
            input.proposedHandle,
            input.now,
          ),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.list_passkeys": {
      const [, input] = effect[1] as ListPasskeys;
      return run_as_task(
        effect,
        () => runtime.list_passkeys(input.userId),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.find_passkey": {
      const [, input] = effect[1] as FindPasskey;
      return run_nullable_as_task(
        effect,
        () => runtime.find_passkey(input.id),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.store_passkey": {
      const [, input] = effect[1] as StorePasskey;
      return run_as_task(
        effect,
        () => runtime.store_passkey(input),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.update_usage": {
      const [, input] = effect[1] as UpdatePasskeyUsage;
      return run_as_task(
        effect,
        () => runtime.update_passkey_usage(input),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.rename_passkey": {
      const [, input] = effect[1] as RenamePasskey;
      return run_as_task(
        effect,
        () => runtime.rename_passkey(input.id, input.userId, input.name),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.delete_passkey": {
      const [, input] = effect[1] as DeletePasskey;
      return run_as_task(
        effect,
        () => runtime.delete_passkey(input.id, input.userId),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.store_ceremony": {
      const [, input] = effect[1] as StoreCeremony;
      return run_as_task(
        effect,
        () => runtime.store_ceremony(input),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.consume_ceremony": {
      const [, input] = effect[1] as ConsumeCeremony;
      return run_nullable_as_task(
        effect,
        () => runtime.consume_ceremony(input),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.delete_user_passkeys": {
      const [, input] = effect[1] as DeleteUserPasskeys;
      return run_as_task(
        effect,
        () => runtime.delete_user_passkeys(input.userId),
        (program) => run_passkey_repository(program, runtime),
      );
    }
    case "passkey.repository.purge_expired": {
      const [, input] = effect[1] as PurgeExpired;
      return run_as_task(
        effect,
        () => runtime.purge_expired(input.now),
        (program) => run_passkey_repository(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutPasskeyRepositoryCapability<requirements>,
    (value) => run_passkey_repository(effect[2](value), runtime),
  );
}

export function run_passkey_webauthn<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    PasskeyRuntime,
    | "generate_authentication_options"
    | "generate_registration_options"
    | "verify_authentication"
    | "verify_registration"
  >,
): Effect<
  WithoutPasskeyWebAuthnCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "passkey.webauthn.generate_registration_options": {
      const [, input] = effect[1] as GenerateRegistrationOptions;
      return run_as_task(
        effect,
        () => runtime.generate_registration_options(input),
        (program) => run_passkey_webauthn(program, runtime),
      );
    }
    case "passkey.webauthn.verify_registration": {
      const [, input] = effect[1] as VerifyRegistration;
      return run_nullable_as_task(
        effect,
        () => runtime.verify_registration(input),
        (program) => run_passkey_webauthn(program, runtime),
      );
    }
    case "passkey.webauthn.generate_authentication_options": {
      const [, input] = effect[1] as GenerateAuthenticationOptions;
      return run_as_task(
        effect,
        () => runtime.generate_authentication_options(
          to_nullable(input.passkeys),
        ),
        (program) => run_passkey_webauthn(program, runtime),
      );
    }
    case "passkey.webauthn.verify_authentication": {
      const [, input] = effect[1] as VerifyAuthentication;
      return run_nullable_as_task(
        effect,
        () => runtime.verify_authentication(input),
        (program) => run_passkey_webauthn(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutPasskeyWebAuthnCapability<requirements>,
    (value) => run_passkey_webauthn(effect[2](value), runtime),
  );
}

function run_as_task<requirements, next_requirements, output>(
  effect: Effect<requirements, output> & { readonly 0: "impure" },
  execute: () => Promise<unknown>,
  resume: (
    effect: Effect<requirements, output>,
  ) => Effect<next_requirements, output>,
): Effect<next_requirements | Uses<AsTask>, output> {
  return Effect.bind(
    Effect.lift(from_fn(execute)),
    (value) => resume(effect[2](value)),
  );
}

function run_nullable_as_task<requirements, next_requirements, output>(
  effect: Effect<requirements, output> & { readonly 0: "impure" },
  execute: () => Promise<unknown | null | undefined>,
  resume: (
    effect: Effect<requirements, output>,
  ) => Effect<next_requirements, output>,
): Effect<next_requirements | Uses<AsTask>, output> {
  return Effect.bind(
    Effect.lift(from_nullable_task(execute)),
    (value) => resume(effect[2](value)),
  );
}
