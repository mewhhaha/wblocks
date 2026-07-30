import { describe, expect, it } from "vitest";
import { Either, either } from "@mewhhaha/typeclasses/either";
import type { Effect } from "@mewhhaha/typeclasses/effects";
import {
  type IdentityRuntime,
} from "../src/capabilities.ts";
import { run_identity_program } from "../src/execution.ts";
import type {
  SessionRecord,
  StoredSession,
  UserRecord,
} from "../src/domain.ts";
import {
  complete_email_authentication_program,
  complete_passkey_step_up_program,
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
