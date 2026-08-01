import {
  Effect,
  type Operation,
  type TaggedOperation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import type { MaybeValue } from "@mewhhaha/typeclasses/maybe";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";
import {
  now,
  random_id,
  random_token,
  sha256,
  type SystemRuntime,
} from "typeclasses/system";
import { from_nullable_task } from "typeclasses/task";
import type { UserDeletedEvent } from "./contracts.ts";
import type {
  PendingUserEvent,
  SessionRecord,
  SessionWithUser,
  StoredSession,
  UserRecord,
  UserStatus,
} from "./domain.ts";

export type GetOrCreateUser =
  & Operation<UserRecord>
  & readonly [
    "identity.repository.get_or_create_user",
    {
      readonly email: string;
      readonly proposedId: string;
      readonly now: number;
    },
  ];

export type GetUser =
  & Operation<MaybeValue<UserRecord>>
  & readonly ["identity.repository.get_user", { readonly id: string }];

export type CreateSession =
  & Operation<MaybeValue<SessionRecord>>
  & readonly [
    "identity.repository.create_session",
    { readonly session: StoredSession },
  ];

export type ReplaceSession =
  & Operation<MaybeValue<SessionRecord>>
  & readonly [
    "identity.repository.replace_session",
    {
      readonly previousSessionId: string;
      readonly userId: string;
      readonly replacement: StoredSession;
      readonly revokedAt: number;
    },
  ];

export type FindSession =
  & Operation<MaybeValue<SessionWithUser>>
  & readonly [
    "identity.repository.find_session",
    {
      readonly tokenHash: string;
      readonly now: number;
    },
  ];

export type FindSessionById =
  & Operation<MaybeValue<SessionWithUser>>
  & readonly [
    "identity.repository.find_session_by_id",
    {
      readonly sessionId: string;
      readonly userId: string;
      readonly now: number;
    },
  ];

export type RevokeSession =
  & Operation<void>
  & readonly [
    "identity.repository.revoke_session",
    {
      readonly sessionId: string;
      readonly userId: string;
      readonly revokedAt: number;
    },
  ];

export type RevokeUserSessions =
  & Operation<void>
  & readonly [
    "identity.repository.revoke_user_sessions",
    {
      readonly userId: string;
      readonly revokedAt: number;
    },
  ];

export type DeleteUser =
  & Operation<boolean>
  & readonly [
    "identity.repository.delete_user",
    {
      readonly userId: string;
      readonly event: UserDeletedEvent;
      readonly occurredAt: number;
    },
  ];

export type SetUserStatus =
  & Operation<boolean>
  & readonly [
    "identity.repository.set_user_status",
    {
      readonly userId: string;
      readonly status: UserStatus;
      readonly now: number;
    },
  ];

const list_pending_user_events_operation = Effect.operation<
  readonly PendingUserEvent[]
>()(["identity.repository.list_pending_user_events"]);

export type ListPendingUserEvents =
  typeof list_pending_user_events_operation;

export type RecordEventAttempt =
  & Operation<void>
  & readonly [
    "identity.repository.record_event_attempt",
    { readonly eventId: string },
  ];

export type MarkEventDelivered =
  & Operation<void>
  & readonly [
    "identity.repository.mark_event_delivered",
    {
      readonly eventId: string;
      readonly deliveredAt: number;
    },
  ];

export type PurgeExpired =
  & Operation<void>
  & readonly [
    "identity.repository.purge_expired",
    { readonly now: number },
  ];

export type PublishUserEvent =
  & Operation<boolean>
  & readonly [
    "identity.events.publish_user_deleted",
    { readonly event: UserDeletedEvent },
  ];

export type IdentityCapability =
  | IdentityEventCapability
  | IdentityOutboxCapability
  | IdentitySessionCapability
  | IdentityUserCapability;

export type IdentityUserCapability =
  | DeleteUser
  | GetOrCreateUser
  | GetUser
  | SetUserStatus;
export type IdentitySessionCapability =
  | CreateSession
  | FindSession
  | FindSessionById
  | ReplaceSession
  | RevokeSession
  | RevokeUserSessions;
export type IdentityOutboxCapability =
  | ListPendingUserEvents
  | MarkEventDelivered
  | PurgeExpired
  | RecordEventAttempt;
export type IdentityEventCapability = PublishUserEvent;

export type IdentityRepositoryRuntime = SystemRuntime & {
  get_or_create_user(
    email: string,
    proposedId: string,
    now: number,
  ): Promise<UserRecord>;
  get_user(id: string): Promise<UserRecord | null>;
  create_session(session: StoredSession): Promise<SessionRecord | null>;
  replace_session(
    previousSessionId: string,
    userId: string,
    replacement: StoredSession,
    revokedAt: number,
  ): Promise<SessionRecord | null>;
  find_session(
    tokenHash: string,
    now: number,
  ): Promise<SessionWithUser | null>;
  find_session_by_id(
    sessionId: string,
    userId: string,
    now: number,
  ): Promise<SessionWithUser | null>;
  revoke_session(
    sessionId: string,
    userId: string,
    revokedAt: number,
  ): Promise<void>;
  revoke_user_sessions(userId: string, revokedAt: number): Promise<void>;
  delete_user(
    userId: string,
    event: UserDeletedEvent,
    occurredAt: number,
  ): Promise<boolean>;
  set_user_status(
    userId: string,
    status: UserStatus,
    now: number,
  ): Promise<boolean>;
  list_pending_user_events(): Promise<readonly PendingUserEvent[]>;
  record_event_attempt(eventId: string): Promise<void>;
  mark_event_delivered(eventId: string, deliveredAt: number): Promise<void>;
  purge_expired(now: number): Promise<void>;
};

export type IdentityEventRuntime = {
  publish_user_event(event: UserDeletedEvent): Promise<boolean>;
};

export type IdentityRuntime = IdentityRepositoryRuntime & IdentityEventRuntime;

type WithoutIdentityUserCapability<requirements> =
  requirements extends IdentityUserCapability ? never : requirements;
type WithoutIdentitySessionCapability<requirements> =
  requirements extends IdentitySessionCapability ? never : requirements;
type WithoutIdentityOutboxCapability<requirements> =
  requirements extends IdentityOutboxCapability ? never : requirements;
type WithoutIdentityEventCapability<requirements> =
  requirements extends IdentityEventCapability ? never : requirements;

export { now, random_id, random_token };

export function hash_secret(secret: string) {
  return sha256(secret);
}

export function get_or_create_user(
  email: string,
  proposedId: string,
  timestamp: number,
): Effect<GetOrCreateUser, UserRecord> {
  return Effect.send<GetOrCreateUser>([
    "identity.repository.get_or_create_user",
    { email, proposedId, now: timestamp },
  ]);
}

export function get_user(id: string): Effect<GetUser, MaybeValue<UserRecord>> {
  return Effect.send<GetUser>(["identity.repository.get_user", { id }]);
}

export function create_session(
  session: StoredSession,
): Effect<CreateSession, MaybeValue<SessionRecord>> {
  return Effect.send<CreateSession>([
    "identity.repository.create_session",
    { session },
  ]);
}

export function replace_session(
  previousSessionId: string,
  userId: string,
  replacement: StoredSession,
  revokedAt: number,
): Effect<ReplaceSession, MaybeValue<SessionRecord>> {
  return Effect.send<ReplaceSession>([
    "identity.repository.replace_session",
    { previousSessionId, userId, replacement, revokedAt },
  ]);
}

export function find_session(
  tokenHash: string,
  timestamp: number,
): Effect<FindSession, MaybeValue<SessionWithUser>> {
  return Effect.send<FindSession>([
    "identity.repository.find_session",
    { tokenHash, now: timestamp },
  ]);
}

export function find_session_by_id(
  sessionId: string,
  userId: string,
  timestamp: number,
): Effect<FindSessionById, MaybeValue<SessionWithUser>> {
  return Effect.send<FindSessionById>([
    "identity.repository.find_session_by_id",
    { sessionId, userId, now: timestamp },
  ]);
}

export function revoke_session(
  sessionId: string,
  userId: string,
  revokedAt: number,
): Effect<RevokeSession, void> {
  return Effect.send<RevokeSession>([
    "identity.repository.revoke_session",
    { sessionId, userId, revokedAt },
  ]);
}

export function revoke_user_sessions(
  userId: string,
  revokedAt: number,
): Effect<RevokeUserSessions, void> {
  return Effect.send<RevokeUserSessions>([
    "identity.repository.revoke_user_sessions",
    { userId, revokedAt },
  ]);
}

export function delete_user(
  userId: string,
  event: UserDeletedEvent,
  occurredAt: number,
): Effect<DeleteUser, boolean> {
  return Effect.send<DeleteUser>([
    "identity.repository.delete_user",
    { userId, event, occurredAt },
  ]);
}

export function set_user_status(
  userId: string,
  status: UserStatus,
  timestamp: number,
): Effect<SetUserStatus, boolean> {
  return Effect.send<SetUserStatus>([
    "identity.repository.set_user_status",
    { userId, status, now: timestamp },
  ]);
}

export function list_pending_user_events(): Effect<
  ListPendingUserEvents,
  readonly PendingUserEvent[]
> {
  return Effect.send(list_pending_user_events_operation);
}

export function record_event_attempt(
  eventId: string,
): Effect<RecordEventAttempt, void> {
  return Effect.send<RecordEventAttempt>([
    "identity.repository.record_event_attempt",
    { eventId },
  ]);
}

export function mark_event_delivered(
  eventId: string,
  deliveredAt: number,
): Effect<MarkEventDelivered, void> {
  return Effect.send<MarkEventDelivered>([
    "identity.repository.mark_event_delivered",
    { eventId, deliveredAt },
  ]);
}

export function purge_expired(
  timestamp: number,
): Effect<PurgeExpired, void> {
  return Effect.send<PurgeExpired>([
    "identity.repository.purge_expired",
    { now: timestamp },
  ]);
}

export function publish_user_event(
  event: UserDeletedEvent,
): Effect<PublishUserEvent, boolean> {
  return Effect.send<PublishUserEvent>([
    "identity.events.publish_user_deleted",
    { event },
  ]);
}

export function run_identity_users<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    IdentityRepositoryRuntime,
    "delete_user" | "get_or_create_user" | "get_user" | "set_user_status"
  >,
): Effect<
  WithoutIdentityUserCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "identity.repository.get_or_create_user": {
      const [, input] = effect[1] as GetOrCreateUser;
      return run_as_task(
        effect,
        () =>
          runtime.get_or_create_user(
            input.email,
            input.proposedId,
            input.now,
          ),
        (program) => run_identity_users(program, runtime),
      );
    }
    case "identity.repository.get_user": {
      const [, input] = effect[1] as GetUser;
      return run_nullable_as_task(
        effect,
        () => runtime.get_user(input.id),
        (program) => run_identity_users(program, runtime),
      );
    }
    case "identity.repository.delete_user": {
      const [, input] = effect[1] as DeleteUser;
      return run_as_task(
        effect,
        () =>
          runtime.delete_user(
            input.userId,
            input.event,
            input.occurredAt,
          ),
        (program) => run_identity_users(program, runtime),
      );
    }
    case "identity.repository.set_user_status": {
      const [, input] = effect[1] as SetUserStatus;
      return run_as_task(
        effect,
        () => runtime.set_user_status(input.userId, input.status, input.now),
        (program) => run_identity_users(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutIdentityUserCapability<requirements>,
    (value) => run_identity_users(effect[2](value), runtime),
  );
}

export function run_identity_sessions<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    IdentityRepositoryRuntime,
    | "create_session"
    | "find_session"
    | "find_session_by_id"
    | "replace_session"
    | "revoke_session"
    | "revoke_user_sessions"
  >,
): Effect<
  WithoutIdentitySessionCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "identity.repository.create_session": {
      const [, input] = effect[1] as CreateSession;
      return run_nullable_as_task(
        effect,
        () => runtime.create_session(input.session),
        (program) => run_identity_sessions(program, runtime),
      );
    }
    case "identity.repository.replace_session": {
      const [, input] = effect[1] as ReplaceSession;
      return run_nullable_as_task(
        effect,
        () =>
          runtime.replace_session(
            input.previousSessionId,
            input.userId,
            input.replacement,
            input.revokedAt,
          ),
        (program) => run_identity_sessions(program, runtime),
      );
    }
    case "identity.repository.find_session": {
      const [, input] = effect[1] as FindSession;
      return run_nullable_as_task(
        effect,
        () => runtime.find_session(input.tokenHash, input.now),
        (program) => run_identity_sessions(program, runtime),
      );
    }
    case "identity.repository.find_session_by_id": {
      const [, input] = effect[1] as FindSessionById;
      return run_nullable_as_task(
        effect,
        () =>
          runtime.find_session_by_id(
            input.sessionId,
            input.userId,
            input.now,
          ),
        (program) => run_identity_sessions(program, runtime),
      );
    }
    case "identity.repository.revoke_session": {
      const [, input] = effect[1] as RevokeSession;
      return run_as_task(
        effect,
        () =>
          runtime.revoke_session(
            input.sessionId,
            input.userId,
            input.revokedAt,
          ),
        (program) => run_identity_sessions(program, runtime),
      );
    }
    case "identity.repository.revoke_user_sessions": {
      const [, input] = effect[1] as RevokeUserSessions;
      return run_as_task(
        effect,
        () => runtime.revoke_user_sessions(input.userId, input.revokedAt),
        (program) => run_identity_sessions(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutIdentitySessionCapability<requirements>,
    (value) => run_identity_sessions(effect[2](value), runtime),
  );
}

export function run_identity_outbox<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: Pick<
    IdentityRepositoryRuntime,
    | "list_pending_user_events"
    | "mark_event_delivered"
    | "purge_expired"
    | "record_event_attempt"
  >,
): Effect<
  WithoutIdentityOutboxCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "identity.repository.list_pending_user_events":
      return run_as_task(
        effect,
        () => runtime.list_pending_user_events(),
        (program) => run_identity_outbox(program, runtime),
      );
    case "identity.repository.record_event_attempt": {
      const [, input] = effect[1] as RecordEventAttempt;
      return run_as_task(
        effect,
        () => runtime.record_event_attempt(input.eventId),
        (program) => run_identity_outbox(program, runtime),
      );
    }
    case "identity.repository.mark_event_delivered": {
      const [, input] = effect[1] as MarkEventDelivered;
      return run_as_task(
        effect,
        () => runtime.mark_event_delivered(input.eventId, input.deliveredAt),
        (program) => run_identity_outbox(program, runtime),
      );
    }
    case "identity.repository.purge_expired": {
      const [, input] = effect[1] as PurgeExpired;
      return run_as_task(
        effect,
        () => runtime.purge_expired(input.now),
        (program) => run_identity_outbox(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutIdentityOutboxCapability<requirements>,
    (value) => run_identity_outbox(effect[2](value), runtime),
  );
}

export function run_identity_events<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: IdentityEventRuntime,
): Effect<
  WithoutIdentityEventCapability<requirements> | Uses<AsTask>,
  output
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "identity.events.publish_user_deleted": {
      const [, input] = effect[1] as PublishUserEvent;
      return run_as_task(
        effect,
        () => runtime.publish_user_event(input.event),
        (program) => run_identity_events(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutIdentityEventCapability<requirements>,
    (value) => run_identity_events(effect[2](value), runtime),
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
