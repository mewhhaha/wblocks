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
  string_arbitrary,
} from "@mewhhaha/typeclasses/quickcheck";
import type {
  Principal,
  SessionIssueResult,
} from "@blocks/identity/contracts";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  type PasskeyRuntime,
} from "../src/capabilities.ts";
import type {
  Ceremony,
  NewPasskey,
  PasskeyRecord,
} from "../src/domain.ts";
import {
  type PasskeyRequirements,
  type PasskeyFailure,
  login_options_program,
  registration_options_program,
  step_up_options_program,
  verify_login_program,
  verify_registration_program,
  verify_step_up_program,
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
      limit_login_options_edge: async () => false,
      async store_ceremony() {
        stored = true;
      },
    });

    const result = await execute(login_options_program("203.0.113.5"), runtime);

    expect(result).toEqual(["rate_limited"]);
    expect(stored).toBe(false);
  });

  it("does not create a ceremony after the global rate limit is reached", async () => {
    let stored = false;
    const runtime = passkey_runtime({
      limit_login_options_authoritative: async () => false,
      async store_ceremony() {
        stored = true;
      },
    });

    const result = await execute(login_options_program("203.0.113.5"), runtime);

    expect(result).toEqual(["rate_limited"]);
    expect(stored).toBe(false);
  });
});

describe("verify_registration_program", () => {
  it("stores a verified passkey and records the registration", async () => {
    let stored_passkey: NewPasskey | undefined;
    const runtime = passkey_runtime({
      async consume_ceremony() {
        return ceremony("registration");
      },
      async verify_registration() {
        return new_passkey();
      },
      async store_passkey(input) {
        stored_passkey = input.passkey;
        return true;
      },
    });

    const execution = await run_passkey_program(
      verify_registration_program({
        cookieHeader: "session-cookie",
        ceremonyId: "ceremony-1",
        name: "Laptop",
        response: registration_response(),
      }),
      runtime,
    );
    const result = either<PasskeyFailure, unknown, PasskeyFailure | unknown>(
      (failure) => failure,
      (success) => success,
      Either(execution.outcome),
    );

    expect(result).toMatchObject({ principal });
    expect(stored_passkey).toEqual(new_passkey());
    expect(execution.audit).toEqual([{
      type: "passkey.registered",
      userId: principal.user.id,
    }]);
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
        response: authentication_response(),
      }),
      runtime,
    );

    expect(result).toEqual(["invalid"]);
  });

  it("updates the credential counter before issuing a session", async () => {
    const calls: string[] = [];
    const runtime = passkey_runtime({
      async consume_ceremony() {
        calls.push("consume_ceremony");
        return ceremony("login");
      },
      async find_passkey() {
        calls.push("find_passkey");
        return stored_passkey();
      },
      async verify_authentication() {
        calls.push("verify_authentication");
        return {
          counter: 2,
          deviceType: "singleDevice",
          backedUp: false,
        };
      },
      async update_passkey_usage(input) {
        calls.push(`update_counter:${input.counter}`);
        return true;
      },
      async complete_passkey_authentication() {
        calls.push("issue_session");
        return issued_session();
      },
    });

    const execution = await run_passkey_program(
      verify_login_program({
        ceremonyId: "ceremony-1",
        response: authentication_response(),
      }),
      runtime,
    );
    const result = either<PasskeyFailure, unknown, PasskeyFailure | unknown>(
      (failure) => failure,
      (success) => success,
      Either(execution.outcome),
    );

    expect(result).toMatchObject({
      principal,
      setCookie: "__Host-block-auth=session",
    });
    expect(calls).toEqual([
      "consume_ceremony",
      "find_passkey",
      "verify_authentication",
      "update_counter:2",
      "issue_session",
    ]);
    expect(execution.audit).toEqual([{
      type: "passkey.authentication_completed",
      userId: principal.user.id,
    }]);
  });
});

describe("step_up_options_program", () => {
  it("returns a typed failure before starting a ceremony without passkeys", async () => {
    let ceremony_stored = false;
    const runtime = passkey_runtime({
      async store_ceremony() {
        ceremony_stored = true;
      },
    });

    const result = await execute(
      step_up_options_program("session-cookie"),
      runtime,
    );

    expect(result).toEqual(["no_passkeys"]);
    expect(ceremony_stored).toBe(false);
  });
});

describe("verify_step_up_program", () => {
  it("rejects every generated credential owned by another user", async () => {
    const passkey_property = Program.scope<PasskeyRequirements>();
    const report = await check_effect({
      arbitrary: string_arbitrary({
        alphabet: "abcdefghijklmnopqrstuvwxyz0123456789-_",
        min_length: 1,
        max_length: 80,
      }),
      seed: 45,
      iterations: 200,
      property: (credential_id) =>
        passkey_property(function* () {
          yield* verify_step_up_program({
            cookieHeader: "session-cookie",
            ceremonyId: "ceremony-1",
            response: {
              ...authentication_response(),
              id: credential_id,
              rawId: credential_id,
            },
          });
        }),
      run: async (effect) => {
        let verified = false;
        const runtime = passkey_runtime({
          async consume_ceremony() {
            return ceremony("step_up");
          },
          async find_passkey(credential_id) {
            return {
              ...stored_passkey(),
              id: credential_id,
              userId: `other-user:${credential_id}`,
            };
          },
          async verify_authentication() {
            verified = true;
            return null;
          },
        });
        const execution = await run_passkey_program(effect, runtime);
        const outcome = execution.outcome;

        if (!Left.is(outcome)) {
          return false;
        }

        const [failure] = outcome[1];
        return failure === "invalid" && !verified;
      },
    });

    expect(report.iterations).toBe(200);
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
    limit_login_options_edge: async () => true,
    limit_login_options_authoritative: async () => true,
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
        residentKey: "required",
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

function ceremony(type: Ceremony["type"]): Ceremony {
  return {
    id: "ceremony-1",
    type,
    challenge: "challenge",
    userId: null,
    sessionId: null,
    createdAt: 1_000,
    expiresAt: 301_000,
  };
}

function new_passkey(): NewPasskey {
  return {
    id: "credential-1",
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
    transports: ["internal"],
    deviceType: "singleDevice",
    backedUp: false,
  };
}

function stored_passkey(): PasskeyRecord {
  return {
    ...new_passkey(),
    userId: principal.user.id,
    name: "Laptop",
    createdAt: 1_000,
    lastUsedAt: null,
  };
}

function issued_session(): SessionIssueResult {
  return {
    status: "issued",
    session: {
      principal,
      setCookie: "__Host-block-auth=session",
    },
  };
}

function registration_response(): RegistrationResponseJSON {
  return {
    id: "credential-1",
    rawId: "credential-1",
    response: {
      attestationObject: "",
      clientDataJSON: "",
      transports: ["internal"],
    },
    type: "public-key",
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

function authentication_response(): AuthenticationResponseJSON {
  return {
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
  };
}
