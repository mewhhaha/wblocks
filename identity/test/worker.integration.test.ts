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
    const issued = await exports.default.complete_email_authentication(
      "ada@example.com",
    );

    expect(issued.status).toBe("issued");

    if (issued.status !== "issued") {
      throw new Error(`expected issued session, received ${issued.status}`);
    }

    const response = await exports.default.fetch(new Request(
      "https://app.example.com/api/auth/session",
      {
        headers: { cookie: issued.session.setCookie },
      },
    ));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      principal: issued.session.principal,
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
