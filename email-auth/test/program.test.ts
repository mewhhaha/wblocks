import { describe, expect, it } from "vitest";
import { Either, either } from "@mewhhaha/typeclasses/either";
import type { Effect } from "@mewhhaha/typeclasses/effects";
import {
  type EmailRuntime,
} from "../src/capabilities.ts";
import type {
  EmailAuthConfig,
  StoredMagicLink,
} from "../src/domain.ts";
import {
  type EmailRequirements,
  type EmailFailure,
  request_email_link_program,
  verify_email_code_program,
} from "../src/program.ts";
import { run_email_program } from "../src/execution.ts";
import { default_email_policy } from "../src/effects.ts";

const config: EmailAuthConfig = {
  publicOrigin: "https://app.example.com",
  emailCallbackUrl: "https://app.example.com/auth/callback",
};

describe("request_email_link_program", () => {
  it("records a sent link without exposing the email address", async () => {
    const execution = await run_email_program(
      request_email_link_program("ada@example.com"),
      email_runtime({}),
      default_email_policy(config),
    );

    expect(execution.audit).toEqual([{
      type: "email.link_sent",
      emailHash: "hash:ada@example.com",
    }]);
  });

  it("stores only the code hash and sends the raw code in the callback fragment", async () => {
    let stored: StoredMagicLink | undefined;
    let deliveredUrl: string | undefined;
    const runtime = email_runtime({
      async store_magic_link(magicLink) {
        stored = magicLink;
      },
      async send_magic_link(_email, url) {
        deliveredUrl = url;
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
  });

  it("deletes the one-time link when email delivery fails", async () => {
    let deletedId: string | undefined;
    const runtime = email_runtime({
      async send_magic_link() {
        return ["failed", { message: "email service unavailable" }];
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
