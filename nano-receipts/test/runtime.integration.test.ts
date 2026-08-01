import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { ConfirmedNanoSend } from "nano-protocol";
import {
  apply_confirmed_send,
  create_stored_intent,
} from "../src/domain.ts";
import { create_receipt_runtime } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const account =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";

beforeAll(async () => {
  await applyD1Migrations(env.NANO_RECEIPTS_DB, env.TEST_MIGRATIONS);
});

describe("Nano receipt D1 runtime", () => {
  it("returns an existing intent for an identical idempotent request", async () => {
    const runtime = create_receipt_runtime(env.NANO_RECEIPTS_DB);
    const intent = create_stored_intent("intent-idempotent", {
      idempotencyKey: "idempotent-key",
      externalReference: "order-idempotent",
      destinationAccount: account,
      expectedAmountRaw: "10",
      expiresAt: null,
    }, 1_000);

    const first = await runtime.create_intent(intent);
    const second = await runtime.create_intent({
      ...intent,
      id: "unused-id",
      expiresAt: new Date(Date.parse(intent.expiresAt) + 60_000).toISOString(),
      watchUntil: new Date(Date.parse(intent.watchUntil) + 60_000).toISOString(),
    });

    expect(first.status).toBe("created");
    expect(second).toEqual({ status: "existing", intent });
  });

  it("counts a confirmed send only once across repeated delivery", async () => {
    const runtime = create_receipt_runtime(env.NANO_RECEIPTS_DB);
    const intent = create_stored_intent("intent-confirmation", {
      idempotencyKey: "confirmation-key",
      externalReference: "order-confirmation",
      destinationAccount:
        "nano_1111111111111111111111111111111111111111111111111117353trpda",
      expectedAmountRaw: "10",
      expiresAt: null,
    }, 1_000);
    await runtime.create_intent(intent);
    const transition = apply_confirmed_send(intent, confirmation(intent.destinationAccount));

    await runtime.commit_transition(transition);
    await runtime.commit_transition(transition);

    const stored = await runtime.find_intent(intent.id);
    const receipt = await runtime.find_receipt(intent.id);
    expect(stored?.receivedAmountRaw).toBe("10");
    expect(receipt?.transfers).toHaveLength(1);
  });
});

function confirmation(destinationAccount: string): ConfirmedNanoSend {
  return {
    version: 1,
    blockHash: "A".repeat(64),
    sourceAccount: account,
    destinationAccount,
    amountRaw: "10",
    nodeObservedAt: new Date(2_000).toISOString(),
    observerObservedAt: new Date(3_000).toISOString(),
  };
}
