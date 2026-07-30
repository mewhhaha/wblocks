import {
  Effect,
  type Operation,
  type TaggedOperation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import type { MaybeValue } from "@mewhhaha/typeclasses/maybe";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import type { SessionIssueResult } from "@blocks/identity/contracts";
import {
  now,
  random_id,
  random_token,
  sha256,
  type SystemRuntime,
} from "@blocks/typeclasses/system";
import { from_nullable_task } from "@blocks/typeclasses/task";
import type {
  MagicLinkRecord,
  StoredMagicLink,
} from "./domain.ts";

export type EmailDeliveryResult =
  | readonly ["sent"]
  | readonly ["failed", { readonly message: string }];

export type EmailLimitDecision = {
  readonly emailAllowed: boolean;
  readonly globalAllowed: boolean;
};

export type CheckEmailLimits =
  & Operation<EmailLimitDecision>
  & readonly [
    "email.rate_limit.check",
    { readonly emailHash: string },
  ];

export type SendMagicLink =
  & Operation<EmailDeliveryResult>
  & readonly [
    "email.delivery.send_magic_link",
    {
      readonly email: string;
      readonly url: string;
    },
  ];

export type StoreMagicLink =
  & Operation<void>
  & readonly [
    "email.repository.store_magic_link",
    { readonly magicLink: StoredMagicLink },
  ];

export type DeleteMagicLink =
  & Operation<void>
  & readonly [
    "email.repository.delete_magic_link",
    { readonly id: string },
  ];

export type ConsumeMagicLink =
  & Operation<MaybeValue<MagicLinkRecord>>
  & readonly [
    "email.repository.consume_magic_link",
    {
      readonly codeHash: string;
      readonly now: number;
    },
  ];

export type ConsumeOtherMagicLinks =
  & Operation<void>
  & readonly [
    "email.repository.consume_other_magic_links",
    {
      readonly email: string;
      readonly exceptId: string;
      readonly now: number;
    },
  ];

export type PurgeExpired =
  & Operation<void>
  & readonly [
    "email.repository.purge_expired",
    { readonly now: number },
  ];

export type CompleteEmailAuthentication =
  & Operation<SessionIssueResult>
  & readonly [
    "email.identity.complete_authentication",
    { readonly email: string },
  ];

export type EmailCapability =
  | EmailDeliveryCapability
  | EmailIdentityCapability
  | EmailRateLimitCapability
  | EmailRepositoryCapability;

export type EmailRateLimitCapability = CheckEmailLimits;
export type EmailDeliveryCapability = SendMagicLink;
export type EmailIdentityCapability = CompleteEmailAuthentication;
export type EmailRepositoryCapability =
  | ConsumeMagicLink
  | ConsumeOtherMagicLinks
  | DeleteMagicLink
  | PurgeExpired
  | StoreMagicLink;

export type EmailRuntime = SystemRuntime & {
  limit_email_address(emailHash: string): Promise<boolean>;
  limit_email_global(): Promise<boolean>;
  send_magic_link(email: string, url: string): Promise<EmailDeliveryResult>;
  store_magic_link(magicLink: StoredMagicLink): Promise<void>;
  delete_magic_link(id: string): Promise<void>;
  consume_magic_link(
    codeHash: string,
    now: number,
  ): Promise<MagicLinkRecord | null>;
  consume_other_magic_links(
    email: string,
    exceptId: string,
    now: number,
  ): Promise<void>;
  purge_expired(now: number): Promise<void>;
  complete_email_authentication(email: string): Promise<SessionIssueResult>;
};

type WithoutEmailRateLimitCapability<requirements> =
  requirements extends EmailRateLimitCapability ? never : requirements;
type WithoutEmailDeliveryCapability<requirements> =
  requirements extends EmailDeliveryCapability ? never : requirements;
type WithoutEmailIdentityCapability<requirements> =
  requirements extends EmailIdentityCapability ? never : requirements;
type WithoutEmailRepositoryCapability<requirements> =
  requirements extends EmailRepositoryCapability ? never : requirements;

export { now, random_id, random_token };

export function hash_secret(secret: string) {
  return sha256(secret);
}

export function check_email_limits(
  emailHash: string,
): Effect<CheckEmailLimits, EmailLimitDecision> {
  return Effect.send<CheckEmailLimits>([
    "email.rate_limit.check",
    { emailHash },
  ]);
}

export function send_magic_link(
  email: string,
  url: string,
): Effect<SendMagicLink, EmailDeliveryResult> {
  return Effect.send<SendMagicLink>([
    "email.delivery.send_magic_link",
    { email, url },
  ]);
}

export function store_magic_link(
  magicLink: StoredMagicLink,
): Effect<StoreMagicLink, void> {
  return Effect.send<StoreMagicLink>([
    "email.repository.store_magic_link",
    { magicLink },
  ]);
}

export function delete_magic_link(id: string): Effect<DeleteMagicLink, void> {
  return Effect.send<DeleteMagicLink>([
    "email.repository.delete_magic_link",
    { id },
  ]);
}

export function consume_magic_link(
  codeHash: string,
  timestamp: number,
): Effect<ConsumeMagicLink, MaybeValue<MagicLinkRecord>> {
  return Effect.send<ConsumeMagicLink>([
    "email.repository.consume_magic_link",
    { codeHash, now: timestamp },
  ]);
}

export function consume_other_magic_links(
  email: string,
  exceptId: string,
  timestamp: number,
): Effect<ConsumeOtherMagicLinks, void> {
  return Effect.send<ConsumeOtherMagicLinks>([
    "email.repository.consume_other_magic_links",
    { email, exceptId, now: timestamp },
  ]);
}

export function purge_expired(
  timestamp: number,
): Effect<PurgeExpired, void> {
  return Effect.send<PurgeExpired>([
    "email.repository.purge_expired",
    { now: timestamp },
  ]);
}

export function complete_email_authentication(
  email: string,
): Effect<CompleteEmailAuthentication, SessionIssueResult> {
  return Effect.send<CompleteEmailAuthentication>([
    "email.identity.complete_authentication",
    { email },
  ]);
}

export function run_email_rate_limits<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    EmailRuntime,
    "limit_email_address" | "limit_email_global"
  >,
): Effect<
  WithoutEmailRateLimitCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "email.rate_limit.check": {
      const [, input] = effect[1] as CheckEmailLimits;
      const decision = Applicative.lift(
        (emailAllowed, globalAllowed): EmailLimitDecision => ({
          emailAllowed,
          globalAllowed,
        }),
        from_fn(() => runtime.limit_email_address(input.emailHash)),
        from_fn(() => runtime.limit_email_global()),
      );
      return Effect.bind(
        Effect.lift(decision),
        (value) => run_email_rate_limits(effect[2](value), runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutEmailRateLimitCapability<requirements>,
    (value) => run_email_rate_limits(effect[2](value), runtime),
  );
}

export function run_email_delivery<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<EmailRuntime, "send_magic_link">,
): Effect<
  WithoutEmailDeliveryCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "email.delivery.send_magic_link": {
      const [, input] = effect[1] as SendMagicLink;
      return run_as_task(
        effect,
        () => runtime.send_magic_link(input.email, input.url),
        (program) => run_email_delivery(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutEmailDeliveryCapability<requirements>,
    (value) => run_email_delivery(effect[2](value), runtime),
  );
}

export function run_email_repository<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    EmailRuntime,
    | "consume_magic_link"
    | "consume_other_magic_links"
    | "delete_magic_link"
    | "purge_expired"
    | "store_magic_link"
  >,
): Effect<
  WithoutEmailRepositoryCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "email.repository.store_magic_link": {
      const [, input] = effect[1] as StoreMagicLink;
      return run_as_task(
        effect,
        () => runtime.store_magic_link(input.magicLink),
        (program) => run_email_repository(program, runtime),
      );
    }
    case "email.repository.delete_magic_link": {
      const [, input] = effect[1] as DeleteMagicLink;
      return run_as_task(
        effect,
        () => runtime.delete_magic_link(input.id),
        (program) => run_email_repository(program, runtime),
      );
    }
    case "email.repository.consume_magic_link": {
      const [, input] = effect[1] as ConsumeMagicLink;
      return run_nullable_as_task(
        effect,
        () => runtime.consume_magic_link(input.codeHash, input.now),
        (program) => run_email_repository(program, runtime),
      );
    }
    case "email.repository.consume_other_magic_links": {
      const [, input] = effect[1] as ConsumeOtherMagicLinks;
      return run_as_task(
        effect,
        () =>
          runtime.consume_other_magic_links(
            input.email,
            input.exceptId,
            input.now,
          ),
        (program) => run_email_repository(program, runtime),
      );
    }
    case "email.repository.purge_expired": {
      const [, input] = effect[1] as PurgeExpired;
      return run_as_task(
        effect,
        () => runtime.purge_expired(input.now),
        (program) => run_email_repository(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutEmailRepositoryCapability<requirements>,
    (value) => run_email_repository(effect[2](value), runtime),
  );
}

export function run_email_identity<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<EmailRuntime, "complete_email_authentication">,
): Effect<
  WithoutEmailIdentityCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "email.identity.complete_authentication": {
      const [, input] = effect[1] as CompleteEmailAuthentication;
      return run_as_task(
        effect,
        () => runtime.complete_email_authentication(input.email),
        (program) => run_email_identity(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutEmailIdentityCapability<requirements>,
    (value) => run_email_identity(effect[2](value), runtime),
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
