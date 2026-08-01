import { describe, expect, it } from "vitest";
import {
  Either,
  Left,
  either,
} from "@mewhhaha/typeclasses/either";
import {
  Program,
  type Effect,
} from "@mewhhaha/typeclasses/effects";
import {
  check_effect,
  pair_arbitrary,
  string_arbitrary,
} from "@mewhhaha/typeclasses/quickcheck";
import {
  type IdentityRuntime,
} from "../src/capabilities.ts";
import { run_identity_program } from "../src/execution.ts";
import type {
  PendingUserEvent,
  SessionRecord,
  SessionWithUser,
  StoredSession,
  UserRecord,
} from "../src/domain.ts";
import {
  authenticate_session_program,
  complete_email_authentication_program,
  complete_passkey_step_up_program,
  delete_current_user_program,
  scheduled_maintenance_program,
  type IdentityFailure,
  type IdentityRequirements,
} from "../src/program.ts";

const user: UserRecord = {
  id: "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
  email: "ada@example.com",
  status: "active",
  createdAt: 500,
  updatedAt: 500,
};

describe("complete_email_authentication_program", () => {
  it("records the issued authentication method in the audit stream", async () => {
    const runtime = identity_runtime({
      async get_or_create_user() {
        return user;
      },
      async create_session(session) {
        return session_record(session);
      },
    });

    const execution = await run_identity_program(
      complete_email_authentication_program("ada@example.com"),
      runtime,
    );

    expect(execution.audit).toEqual([{
      type: "identity.session_issued",
      userId: user.id,
      method: "email",
    }]);
  });

  it("creates an identity session containing only an email proof", async () => {
    let stored: StoredSession | undefined;
    const runtime = identity_runtime({
      async get_or_create_user() {
        return user;
      },
      async create_session(session) {
        stored = session;
        return session_record(session);
      },
    });

    const result = await execute(
      complete_email_authentication_program(" Ada@Example.com "),
      runtime,
    );

    expect(result).toMatchObject({
      principal: {
        user: { id: user.id },
      },
    });
    expect(stored).toMatchObject({
      userId: user.id,
      tokenHash: `hash:${"A".repeat(43)}`,
      emailVerifiedAt: 1_000,
      passkeyVerifiedAt: null,
    });
  });

  it("does not create a session for a disabled user", async () => {
    let sessionCreated = false;
    const runtime = identity_runtime({
      async get_or_create_user() {
        return { ...user, status: "disabled" };
      },
      async create_session() {
        sessionCreated = true;
        return null;
      },
    });

    const result = await execute(
      complete_email_authentication_program("ada@example.com"),
      runtime,
    );

    expect(result).toEqual(["user_unavailable"]);
    expect(sessionCreated).toBe(false);
  });
});

describe("complete_passkey_step_up_program", () => {
  it("rotates the session and preserves its previous email proof", async () => {
    let replacement: StoredSession | undefined;
    const runtime = identity_runtime({
      async find_session_by_id() {
        return {
          user,
          session: {
            id: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
            userId: user.id,
            createdAt: 500,
            expiresAt: 9_000,
            emailVerifiedAt: 750,
            passkeyVerifiedAt: null,
            revokedAt: null,
          },
        };
      },
      async replace_session(_previousSessionId, _userId, storedSession) {
        replacement = storedSession;
        return session_record(storedSession);
      },
    });

    const result = await execute(
      complete_passkey_step_up_program({
        userId: user.id,
        sessionId: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
      }),
      runtime,
    );

    expect(result).toMatchObject({
      principal: {
        user: { id: user.id },
      },
    });
    expect(replacement).toMatchObject({
      emailVerifiedAt: 750,
      passkeyVerifiedAt: 1_000,
    });
  });
});

describe("authenticate_session_program", () => {
  it("returns a typed failure before calling persistence without a cookie", async () => {
    const result = await execute(
      authenticate_session_program(null),
      identity_runtime({}),
    );

    expect(result).toEqual(["unauthenticated"]);
  });

  it("hashes the cookie token before looking up its session", async () => {
    let received_hash: string | undefined;
    const runtime = identity_runtime({
      async find_session(token_hash) {
        received_hash = token_hash;
        return session_with_user();
      },
    });

    const result = await execute(
      authenticate_session_program(
        `other=value; __Host-block-auth=${"B".repeat(43)}`,
      ),
      runtime,
    );

    expect(received_hash).toBe(`hash:${"B".repeat(43)}`);
    expect(result).toMatchObject({
      user: { id: user.id },
      session: {
        id: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
      },
    });
  });

  it("finds the session token alongside every generated cookie", async () => {
    const session_token = "B".repeat(43);
    const identity_property = Program.scope<IdentityRequirements>();
    const report = await check_effect({
      arbitrary: pair_arbitrary(
        string_arbitrary({
          alphabet: "abcdefghijklmnopqrstuvwxyz",
          min_length: 1,
          max_length: 20,
        }),
        string_arbitrary({
          alphabet: "abcdefghijklmnopqrstuvwxyz0123456789",
          max_length: 40,
        }),
      ),
      seed: 43,
      iterations: 200,
      property: ([cookie_name, cookie_value]) =>
        identity_property(function* () {
          yield* authenticate_session_program(
            `${cookie_name}=${cookie_value}; __Host-block-auth=${session_token}`,
          );
        }),
      run: async (effect) => {
        let hashed_token: string | undefined;
        let received_hash: string | undefined;
        const runtime = identity_runtime({
          async sha256(value) {
            hashed_token = value;
            return `hash:${value}`;
          },
          async find_session(token_hash) {
            received_hash = token_hash;
            return session_with_user();
          },
        });
        const execution = await run_identity_program(effect, runtime);
        const outcome = execution.outcome;

        if (Left.is(outcome)) {
          return false;
        }

        return hashed_token === session_token &&
          received_hash === `hash:${session_token}`;
      },
    });

    expect(report.iterations).toBe(200);
  });
});

describe("delete_current_user_program", () => {
  it("does not delete a user without recent authentication", async () => {
    let deleted = false;
    const runtime = identity_runtime({
      now: () => 700_001,
      async find_session() {
        return session_with_user({
          emailVerifiedAt: 0,
          passkeyVerifiedAt: null,
        });
      },
      async delete_user() {
        deleted = true;
        return true;
      },
    });

    const result = await execute(
      delete_current_user_program(
        `__Host-block-auth=${"B".repeat(43)}`,
      ),
      runtime,
    );

    expect(result).toEqual(["recent_authentication_required"]);
    expect(deleted).toBe(false);
  });
});

describe("scheduled_maintenance_program", () => {
  it("records delivery attempts and marks only delivered events", async () => {
    const attempts: string[] = [];
    const delivered: string[] = [];
    const first_event_id = "10cc819d-cc4c-4ce2-a5b8-e84b144ba689";
    const second_event_id = "148dd85d-da94-4ddb-8770-36c4777aaafe";
    const runtime = identity_runtime({
      async purge_expired() {},
      async list_pending_user_events() {
        return [
          pending_event(first_event_id),
          pending_event(second_event_id),
        ];
      },
      async record_event_attempt(event_id) {
        attempts.push(event_id);
      },
      async publish_user_event(event) {
        return event.eventId === second_event_id;
      },
      async mark_event_delivered(event_id) {
        delivered.push(event_id);
      },
    });

    await execute(scheduled_maintenance_program(), runtime);

    expect(attempts).toEqual([first_event_id, second_event_id]);
    expect(delivered).toEqual([second_event_id]);
  });
});

async function execute<
  requirements extends IdentityRequirements,
  result,
>(
  program: Effect<requirements, result>,
  runtime: IdentityRuntime,
): Promise<IdentityFailure | result> {
  const execution = await run_identity_program(program, runtime);

  return either<IdentityFailure, result, IdentityFailure | result>(
    (failure) => failure,
    (success) => success,
    Either(execution.outcome),
  );
}

function identity_runtime(
  overrides: Partial<IdentityRuntime>,
): IdentityRuntime {
  const unavailable = async (): Promise<never> => {
    throw new Error("unexpected identity boundary call");
  };

  return {
    now: () => 1_000,
    random_id: () => "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
    random_bytes: () => new Uint8Array(new ArrayBuffer(32)),
    sha256: async (value) => `hash:${value}`,
    get_or_create_user: unavailable,
    get_user: unavailable,
    create_session: unavailable,
    replace_session: unavailable,
    find_session: unavailable,
    find_session_by_id: unavailable,
    revoke_session: unavailable,
    revoke_user_sessions: unavailable,
    delete_user: unavailable,
    set_user_status: unavailable,
    list_pending_user_events: unavailable,
    record_event_attempt: unavailable,
    mark_event_delivered: unavailable,
    purge_expired: unavailable,
    publish_user_event: unavailable,
    ...overrides,
  };
}

function session_record(session: StoredSession): SessionRecord {
  return { ...session, revokedAt: null };
}

function session_with_user(
  overrides: Partial<SessionWithUser["session"]> = {},
): SessionWithUser {
  return {
    user,
    session: {
      id: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
      userId: user.id,
      createdAt: 500,
      expiresAt: 9_000_000,
      emailVerifiedAt: 750,
      passkeyVerifiedAt: null,
      revokedAt: null,
      ...overrides,
    },
  };
}

function pending_event(event_id: string): PendingUserEvent {
  return {
    attempts: 0,
    event: {
      version: 1,
      eventId: event_id,
      type: "user.deleted",
      userId: user.id,
      occurredAt: "1970-01-01T00:00:00.500Z",
    },
  };
}
