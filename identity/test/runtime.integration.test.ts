import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import {
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import type { UserDeletedEvent } from "../src/contracts.ts";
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

describe("identity D1 runtime", () => {
  it("returns the existing user when email creation is repeated", async () => {
    const runtime = create_identity_repository_runtime(env.IDENTITY_DB);
    const first = await runtime.get_or_create_user(
      "ada@example.com",
      "011b7d50-79da-4a06-9a35-6ec90ccf20fe",
      1_000,
    );
    const second = await runtime.get_or_create_user(
      "ada@example.com",
      "148dd85d-da94-4ddb-8770-36c4777aaafe",
      2_000,
    );

    expect(second).toEqual(first);
  });

  it("rotates an active session exactly once", async () => {
    const runtime = create_identity_repository_runtime(env.IDENTITY_DB);
    const user = await runtime.get_or_create_user(
      "grace@example.com",
      "10cc819d-cc4c-4ce2-a5b8-e84b144ba689",
      1_000,
    );
    await runtime.create_session({
      id: "e438d63c-26ea-4817-ad52-930da71f7d4b",
      userId: user.id,
      tokenHash: "previous-hash",
      createdAt: 1_000,
      expiresAt: 100_000,
      emailVerifiedAt: 1_000,
      passkeyVerifiedAt: null,
    });
    const replacement = {
      id: "07ec46c8-3503-4412-b26e-a202b88bbf51",
      userId: user.id,
      tokenHash: "replacement-hash",
      createdAt: 2_000,
      expiresAt: 101_000,
      emailVerifiedAt: 1_000,
      passkeyVerifiedAt: 2_000,
    };

    const first_rotation = await runtime.replace_session(
      "e438d63c-26ea-4817-ad52-930da71f7d4b",
      user.id,
      replacement,
      2_000,
    );
    const repeated_rotation = await runtime.replace_session(
      "e438d63c-26ea-4817-ad52-930da71f7d4b",
      user.id,
      {
        ...replacement,
        id: "948efcbe-1397-42ee-9a84-2dc7903ac0a4",
        tokenHash: "second-replacement-hash",
      },
      3_000,
    );

    expect(first_rotation).toMatchObject({
      id: replacement.id,
      passkeyVerifiedAt: 2_000,
    });
    expect(repeated_rotation).toBeNull();
    expect(await runtime.find_session("previous-hash", 3_000)).toBeNull();
    expect(await runtime.find_session("replacement-hash", 3_000))
      .toMatchObject({ user: { id: user.id } });
  });

  it("deletes the user and preserves its deletion event in the outbox", async () => {
    const runtime = create_identity_repository_runtime(env.IDENTITY_DB);
    const user = await runtime.get_or_create_user(
      "lin@example.com",
      "64d9fbb8-59f0-4603-a443-6d1ca86d61fc",
      1_000,
    );
    const event: UserDeletedEvent = {
      version: 1,
      eventId: "9e66fc0f-f226-4f58-83cc-a3ed13b5b71a",
      type: "user.deleted",
      userId: user.id,
      occurredAt: "1970-01-01T00:00:02.000Z",
    };

    const deleted = await runtime.delete_user(user.id, event, 2_000);

    expect(deleted).toBe(true);
    expect(await runtime.get_user(user.id)).toBeNull();
    expect(await runtime.list_pending_user_events()).toEqual([{
      attempts: 0,
      event,
    }]);
  });
});
