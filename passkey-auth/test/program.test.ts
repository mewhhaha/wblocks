import { describe, expect, it } from "vitest";
import { Either, either } from "@mewhhaha/typeclasses/either";
import type { Effect } from "@mewhhaha/typeclasses/effects";
import type { Principal } from "@blocks/identity/contracts";
import {
  type PasskeyRuntime,
} from "../src/capabilities.ts";
import type { Ceremony } from "../src/domain.ts";
import {
  type PasskeyRequirements,
  type PasskeyFailure,
  login_options_program,
  registration_options_program,
  verify_login_program,
} from "../src/program.ts";
import { run_passkey_program } from "../src/execution.ts";

const principal: Principal = {
  user: {
    id: "user-1",
    email: "ada@example.com",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  session: {
    id: "session-1",
    expiresAt: "2026-02-01T00:00:00.000Z",
    emailVerifiedAt: "2026-01-01T00:00:00.000Z",
    passkeyVerifiedAt: null,
  },
};

describe("registration_options_program", () => {
  it("records the ceremony in the audit stream", async () => {
    const execution = await run_passkey_program(
      registration_options_program("session-cookie"),
      passkey_runtime({}),
    );

    expect(execution.audit).toEqual([{
      type: "passkey.ceremony_started",
      ceremonyId: "ceremony-1",
      ceremonyType: "registration",
    }]);
  });

  it("binds the ceremony to the authenticated user and session", async () => {
    let stored: Ceremony | undefined;
    const runtime = passkey_runtime({
      async store_ceremony(ceremony) {
        stored = ceremony;
      },
    });

    const result = await execute(
      registration_options_program("session-cookie"),
      runtime,
    );

    expect(result).toMatchObject({
      ceremonyId: "ceremony-1",
      options: { challenge: "registration-challenge" },
    });
    expect(stored).toMatchObject({
      type: "registration",
      challenge: "registration-challenge",
      userId: "user-1",
      sessionId: "session-1",
    });
  });

  it("requires recent email authentication for an existing session", async () => {
    const runtime = passkey_runtime({
      authenticate_recent_email: async () => ({ status: "unauthenticated" }),
    });

    const result = await execute(registration_options_program("stale-session"), runtime);

    expect(result).toEqual(["recent_email_required"]);
  });
});

describe("login_options_program", () => {
  it("does not create a ceremony after the client rate limit is reached", async () => {
    let stored = false;
    const runtime = passkey_runtime({
      limit_login_options: async () => false,
      async store_ceremony() {
        stored = true;
      },
    });

    const result = await execute(login_options_program("203.0.113.5"), runtime);

    expect(result).toEqual(["rate_limited"]);
    expect(stored).toBe(false);
  });
});

describe("verify_login_program", () => {
  it("represents a missing ceremony as a typed invalid result", async () => {
    const runtime = passkey_runtime({
      consume_ceremony: async () => null,
    });

    const result = await execute(
      verify_login_program({
        ceremonyId: "missing-ceremony",
        response: {
          id: "credential-1",
          rawId: "credential-1",
          response: {
            authenticatorData: "",
            clientDataJSON: "",
            signature: "",
          },
          type: "public-key",
          clientExtensionResults: {},
          authenticatorAttachment: "platform",
        },
      }),
      runtime,
    );

    expect(result).toEqual(["invalid"]);
  });
});

async function execute<
  requirements extends PasskeyRequirements,
  result,
>(
  program: Effect<requirements, result>,
  runtime: PasskeyRuntime,
): Promise<PasskeyFailure | result> {
  const execution = await run_passkey_program(program, runtime);

  return either<PasskeyFailure, result, PasskeyFailure | result>(
    (failure) => failure,
    (success) => success,
    Either(execution.outcome),
  );
}

function passkey_runtime(overrides: Partial<PasskeyRuntime>): PasskeyRuntime {
  const unavailable = async (): Promise<never> => {
    throw new Error("unexpected passkey boundary call");
  };

  return {
    now: () => 1_000,
    random_id: () => "ceremony-1",
    random_bytes: () => new Uint8Array(new ArrayBuffer(32)),
    sha256: async (value) => `hash:${value}`,
    authenticate_session: async () => ({ status: "authenticated", principal }),
    authenticate_recent_email: async () => ({ status: "authenticated", principal }),
    limit_login_options: async () => true,
    complete_passkey_authentication: unavailable,
    complete_passkey_step_up: unavailable,
    get_or_create_user_handle: async (_userId, handle) => handle,
    list_passkeys: async () => [],
    find_passkey: unavailable,
    store_passkey: unavailable,
    update_passkey_usage: unavailable,
    rename_passkey: unavailable,
    delete_passkey: unavailable,
    store_ceremony: async () => undefined,
    consume_ceremony: unavailable,
    generate_registration_options: async () => ({
      challenge: "registration-challenge",
      rp: { id: "app.example.com", name: "Example App" },
      user: {
        id: "dXNlci0x",
        name: "ada@example.com",
        displayName: "ada@example.com",
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      timeout: 60_000,
      attestation: "none",
      excludeCredentials: [],
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      extensions: {},
      hints: [],
    }),
    verify_registration: unavailable,
    generate_authentication_options: unavailable,
    verify_authentication: unavailable,
    delete_user_passkeys: unavailable,
    purge_expired: unavailable,
    ...overrides,
  };
}
