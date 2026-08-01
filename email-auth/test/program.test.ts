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
import type { SessionIssueResult } from "@blocks/identity/contracts";
import {
  type EmailRuntime,
} from "../src/capabilities.ts";
import {
  resolve_email_request_config,
  type EmailAuthConfig,
  type StoredMagicLink,
} from "../src/domain.ts";
import {
  type EmailRequirements,
  type EmailFailure,
  request_email_link_program,
  scheduled_maintenance_program,
  verify_email_code_program,
} from "../src/program.ts";
import { run_email_program } from "../src/execution.ts";
import { default_email_policy } from "../src/effects.ts";

const config: EmailAuthConfig = {
  publicOrigin: ["exact", "https://app.example.com"],
  emailCallbackUrl: "https://app.example.com/auth/callback",
};

describe("resolve_email_request_config", () => {
  it("uses the Vite-selected localhost port in the email callback", () => {
    const resolved = resolve_email_request_config({
      publicOrigin: ["localhost", "http://localhost"],
      emailCallbackUrl: "http://localhost/auth/callback",
    }, "http://localhost:5197");

    expect(resolved.emailCallbackUrl).toBe(
      "http://localhost:5197/auth/callback",
    );
  });
});

describe("request_email_link_program", () => {
  it("records a sent link without exposing the email address", async () => {
    const execution = await run_email_program(
      request_email_link_program("ada@example.com"),
      email_runtime({}),
      default_email_policy(config),
    );

    expect(execution.audit).toEqual([{
      type: "email.link_sent",
      linkId: "magic-link-id",
    }]);
  });

  it("stores only the code hash and sends the raw code in the callback fragment", async () => {
    let stored: StoredMagicLink | undefined;
    let deliveredUrl: string | undefined;
    let deliveredExpiry: number | undefined;
    const runtime = email_runtime({
      async store_magic_link(magicLink) {
        stored = magicLink;
      },
      async send_magic_link(_email, url, expiresInMs) {
        deliveredUrl = url;
        deliveredExpiry = expiresInMs;
        return ["sent"];
      },
    });

    const result = await execute(
      request_email_link_program("ada@example.com"),
      runtime,
    );

    expect(result).toBeUndefined();
    expect(stored?.codeHash).toBe(`hash:${"A".repeat(43)}`);
    expect(stored?.expiresAt).toBe(601_000);
    expect(deliveredUrl).toBe(
      `https://app.example.com/auth/callback#code=${"A".repeat(43)}`,
    );
    expect(deliveredExpiry).toBe(600_000);
  });

  it("deletes the one-time link when email delivery fails", async () => {
    let deletedId: string | undefined;
    const runtime = email_runtime({
      async send_magic_link() {
        return ["failed"];
      },
      async delete_magic_link(id) {
        deletedId = id;
      },
    });

    const result = await execute(
      request_email_link_program("ada@example.com"),
      runtime,
    );

    expect(result).toEqual(["email_unavailable"]);
    expect(deletedId).toBe("magic-link-id");
  });

  it("does not create a link after a rate limit rejects the address", async () => {
    let stored = false;
    const runtime = email_runtime({
      async limit_email_address() {
        return false;
      },
      async store_magic_link() {
        stored = true;
      },
    });

    const result = await execute(
      request_email_link_program("ada@example.com"),
      runtime,
    );

    expect(result).toEqual(["rate_limited"]);
    expect(stored).toBe(false);
  });

  it("does not create a link after the authoritative limit rejects it", async () => {
    let stored = false;
    const runtime = email_runtime({
      async limit_email_authoritative() {
        return false;
      },
      async store_magic_link() {
        stored = true;
      },
    });

    const result = await execute(
      request_email_link_program("ada@example.com"),
      runtime,
    );

    expect(result).toEqual(["rate_limited"]);
    expect(stored).toBe(false);
  });

  it("starts the independent address and global rate limits together", async () => {
    let addressStarted = false;
    let globalStarted = false;
    let resolveAddress: ((allowed: boolean) => void) | undefined;
    let resolveGlobal: ((allowed: boolean) => void) | undefined;

    function release_limits(): void {
      if (
        !addressStarted ||
        !globalStarted ||
        resolveAddress === undefined ||
        resolveGlobal === undefined
      ) {
        return;
      }

      resolveAddress(true);
      resolveGlobal(true);
    }

    const runtime = email_runtime({
      limit_email_address() {
        return new Promise((resolve) => {
          addressStarted = true;
          resolveAddress = resolve;
          release_limits();
        });
      },
      limit_email_global() {
        return new Promise((resolve) => {
          globalStarted = true;
          resolveGlobal = resolve;
          release_limits();
        });
      },
    });

    const result = await execute(
      request_email_link_program("ada@example.com"),
      runtime,
    );

    expect(result).toBeUndefined();
    expect(addressStarted).toBe(true);
    expect(globalStarted).toBe(true);
  });

  it("keeps every generated email consistent across storage, delivery, and audit effects", async () => {
    const email_property = Program.scope<EmailRequirements>();
    const report = await check_effect({
      arbitrary: string_arbitrary({
        alphabet: "abcdefghijklmnopqrstuvwxyz0123456789",
        min_length: 1,
        max_length: 40,
      }),
      seed: 44,
      iterations: 200,
      property: (local_part) =>
        email_property(function* () {
          yield* request_email_link_program(
            `${local_part}@example.com`,
          );
        }),
      run: async (effect) => {
        let stored: StoredMagicLink | undefined;
        let delivered_email: string | undefined;
        let delivered_url: string | undefined;
        const runtime = email_runtime({
          async store_magic_link(magic_link) {
            stored = magic_link;
          },
          async send_magic_link(email, url) {
            delivered_email = email;
            delivered_url = url;
            return ["sent"];
          },
        });
        const execution = await run_email_program(
          effect,
          runtime,
          default_email_policy(config),
        );
        const outcome = execution.outcome;

        if (Left.is(outcome)) {
          return false;
        }

        if (
          stored === undefined ||
          delivered_email === undefined ||
          delivered_url === undefined
        ) {
          return false;
        }

        const [audit] = execution.audit;

        if (audit === undefined || audit.type !== "email.link_sent") {
          return false;
        }

        const callback = new URL(delivered_url);
        const code_prefix = "#code=";

        if (!callback.hash.startsWith(code_prefix)) {
          return false;
        }

        const code = decodeURIComponent(
          callback.hash.slice(code_prefix.length),
        );

        return stored.email === delivered_email &&
          stored.createdAt === 1_000 &&
          stored.expiresAt === 601_000 &&
          stored.codeHash === `hash:${code}` &&
          stored.codeHash !== code &&
          audit.linkId === stored.id;
      },
    });

    expect(report.iterations).toBe(200);
  });
});

describe("verify_email_code_program", () => {
  it("asks identity to issue a session after consuming the code", async () => {
    let authenticatedEmail: string | undefined;
    const runtime = email_runtime({
      async consume_magic_link() {
        return { id: "magic-link-id", email: "ada@example.com" };
      },
      async consume_other_magic_links() {},
      async complete_email_authentication(email) {
        authenticatedEmail = email;
        return {
          status: "issued",
          session: {
            principal: {
              user: {
                id: "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
                email,
                createdAt: "2026-07-29T00:00:00.000Z",
                updatedAt: "2026-07-29T00:00:00.000Z",
              },
              session: {
                id: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
                expiresAt: "2026-08-28T00:00:00.000Z",
                emailVerifiedAt: "2026-07-29T00:00:00.000Z",
                passkeyVerifiedAt: null,
              },
            },
            setCookie: "__Host-block-auth=session",
          },
        };
      },
    });

    const result = await execute(
      verify_email_code_program("a".repeat(43)),
      runtime,
    );

    expect(result).toMatchObject({
      principal: {
        user: { email: "ada@example.com" },
      },
    });
    expect(authenticatedEmail).toBe("ada@example.com");
  });

  it("does not call identity when the code is missing or expired", async () => {
    let identity_called = false;
    const runtime = email_runtime({
      async consume_magic_link() {
        return null;
      },
      async complete_email_authentication() {
        identity_called = true;
        return { status: "user_unavailable" };
      },
    });

    const result = await execute(
      verify_email_code_program("a".repeat(43)),
      runtime,
    );

    expect(result).toEqual(["invalid_code"]);
    expect(identity_called).toBe(false);
  });

  it("consumes other active links before asking identity for a session", async () => {
    const calls: string[] = [];
    const runtime = email_runtime({
      async consume_magic_link() {
        calls.push("consume_code");
        return { id: "magic-link-id", email: "ada@example.com" };
      },
      async consume_other_magic_links() {
        calls.push("consume_other_links");
      },
      async complete_email_authentication(email) {
        calls.push("issue_session");
        return issued_session(email);
      },
    });

    await execute(verify_email_code_program("a".repeat(43)), runtime);

    expect(calls).toEqual([
      "consume_code",
      "consume_other_links",
      "issue_session",
    ]);
  });

  it("returns a typed failure when identity refuses the user", async () => {
    const runtime = email_runtime({
      async consume_magic_link() {
        return { id: "magic-link-id", email: "ada@example.com" };
      },
      async consume_other_magic_links() {},
      async complete_email_authentication() {
        return { status: "user_unavailable" };
      },
    });

    const execution = await run_email_program(
      verify_email_code_program("a".repeat(43)),
      runtime,
      default_email_policy(config),
    );
    const result = either<EmailFailure, unknown, EmailFailure | unknown>(
      (failure) => failure,
      (success) => success,
      Either(execution.outcome),
    );

    expect(result).toEqual(["user_unavailable"]);
    expect(execution.audit).toEqual([]);
  });
});

describe("scheduled_maintenance_program", () => {
  it("purges links at the interpreted clock time", async () => {
    let purged_at: number | undefined;
    const runtime = email_runtime({
      async purge_expired(timestamp) {
        purged_at = timestamp;
      },
    });

    await execute(scheduled_maintenance_program(), runtime);

    expect(purged_at).toBe(1_000);
  });
});

async function execute<
  requirements extends EmailRequirements,
  result,
>(
  program: Effect<requirements, result>,
  runtime: EmailRuntime,
): Promise<EmailFailure | result> {
  const execution = await run_email_program(
    program,
    runtime,
    default_email_policy(config),
  );

  return either<EmailFailure, result, EmailFailure | result>(
    (failure) => failure,
    (success) => success,
    Either(execution.outcome),
  );
}

function email_runtime(overrides: Partial<EmailRuntime>): EmailRuntime {
  const unavailable = async (): Promise<never> => {
    throw new Error("unexpected email authentication boundary call");
  };

  return {
    now: () => 1_000,
    random_id: () => "magic-link-id",
    random_bytes: () => new Uint8Array(new ArrayBuffer(32)),
    sha256: async (value) => `hash:${value}`,
    limit_email_address: async () => true,
    limit_email_global: async () => true,
    limit_email_authoritative: async () => true,
    send_magic_link: async () => ["sent"],
    store_magic_link: async () => undefined,
    delete_magic_link: async () => undefined,
    consume_magic_link: unavailable,
    consume_other_magic_links: unavailable,
    purge_expired: unavailable,
    complete_email_authentication: unavailable,
    ...overrides,
  };
}

function issued_session(email: string): SessionIssueResult {
  return {
    status: "issued",
    session: {
      principal: {
        user: {
          id: "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
          email,
          createdAt: "2026-07-29T00:00:00.000Z",
          updatedAt: "2026-07-29T00:00:00.000Z",
        },
        session: {
          id: "8a62da1c-e455-45bf-bdf9-53865ddab2ec",
          expiresAt: "2026-08-28T00:00:00.000Z",
          emailVerifiedAt: "2026-07-29T00:00:00.000Z",
          passkeyVerifiedAt: null,
        },
      },
      setCookie: "__Host-block-auth=session",
    },
  };
}
