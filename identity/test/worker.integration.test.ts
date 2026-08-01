import {
  env,
  exports,
} from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import {
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import { create_identity_repository_runtime } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.IDENTITY_DB, env.TEST_MIGRATIONS);
});

describe("identity Worker", () => {
  it("issues and authenticates a session through workerd", async () => {
    const runtime = create_identity_repository_runtime(env.IDENTITY_DB);
    const user = await runtime.get_or_create_user(
      "ada@example.com",
      "3b312ed6-fab4-44d9-83bf-5eb41bdd62cc",
      1_000,
    );
    const token = "A".repeat(43);
    const token_hash = await runtime.sha256(token);
    await runtime.create_session({
      id: "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
      userId: user.id,
      tokenHash: token_hash,
      createdAt: 1_000,
      expiresAt: Date.now() + 60_000,
      emailVerifiedAt: 1_000,
      passkeyVerifiedAt: null,
    });

    const response = await exports.default.fetch(new Request(
      "https://app.example.com/api/auth/session",
      {
        headers: { cookie: `__Host-block-auth=${token}` },
      },
    ));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      principal: {
        user: { id: user.id, email: user.email },
        session: {
          id: "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
        },
      },
    });
  });

  it("returns a typed unauthenticated response without a session", async () => {
    const response = await exports.default.fetch(
      new Request("https://app.example.com/api/auth/session"),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        code: "unauthenticated",
        message: "session is not authenticated",
      },
    });
  });
});
