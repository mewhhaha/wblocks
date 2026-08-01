import { Left } from "@mewhhaha/typeclasses/either";
import { Program } from "@mewhhaha/typeclasses/effects";
import {
  check_effect,
  integer_arbitrary,
} from "@mewhhaha/typeclasses/quickcheck";
import { describe, expect, it } from "vitest";
import type { ConfirmedNanoSend } from "nano-protocol";
import type { ReceiptRepositoryRuntime } from "../src/capabilities.ts";
import { create_stored_intent } from "../src/domain.ts";
import { run_receipt_program } from "../src/execution.ts";
import {
  create_payment_intent_program,
  record_confirmed_send_program,
  type ReceiptRequirements,
} from "../src/program.ts";

const account =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const ReceiptPropertyProgram = Program.scope<ReceiptRequirements>();

describe("Nano receipt programs", () => {
  it("rejects an expiration whose late-payment window exceeds the date range", async () => {
    const controlled = controlled_runtime();
    const execution = await run_receipt_program(
      create_payment_intent_program({
        idempotencyKey: "maximum-date",
        externalReference: "order",
        destinationAccount: account,
        expectedAmountRaw: "1",
        expiresAt: Date.parse("+275760-09-13T00:00:00.000Z"),
      }),
      controlled.runtime,
    );

    expect(execution.outcome).toEqual(["Left", ["invalid_expiration"]]);
  });

  it("records every generated confirmation hash at most once", async () => {
    const report = await check_effect({
      arbitrary: integer_arbitrary({ min: 1, max: 1_000_000 }),
      seed: 20260803,
      iterations: 150,
      property: (amount) => ReceiptPropertyProgram(function* () {
        const send = confirmed_send(String(amount));
        yield* record_confirmed_send_program(send);
        yield* record_confirmed_send_program(send);
      }),
      run: async (program) => {
        const controlled = controlled_runtime();
        const execution = await run_receipt_program(
          program,
          controlled.runtime,
          {
            defaultIntentTtlMs: 15 * 60_000,
            latePaymentWatchMs: 7 * 24 * 60 * 60_000,
          },
        );

        if (Left.is(execution.outcome)) {
          return false;
        }

        return controlled.commit_count() === 1
          && controlled.committed_hashes.size === 1
          && controlled.received_amount() === controlled.confirmed_amount();
      },
    });

    expect(report.iterations).toBe(150);
  });
});

function controlled_runtime(): {
  readonly runtime: ReceiptRepositoryRuntime & {
    now(): number;
    random_id(): string;
    random_bytes(length: number): Uint8Array<ArrayBuffer>;
    sha256(value: string): Promise<string>;
  };
  readonly committed_hashes: Set<string>;
  readonly commit_count: () => number;
  readonly confirmed_amount: () => string;
  readonly received_amount: () => string;
} {
  const committed_hashes = new Set<string>();
  let commit_count = 0;
  let confirmed_amount = "0";
  let intent = create_stored_intent("intent-1", {
    idempotencyKey: "key",
    externalReference: "order",
    destinationAccount: account,
    expectedAmountRaw: "340282366920938463463374607431768211455",
    expiresAt: null,
  }, 0);
  const runtime: ReceiptRepositoryRuntime = {
    async create_intent(proposed) {
      intent = proposed;
      return { status: "created", intent };
    },
    async find_intent() {
      return intent;
    },
    async find_intent_by_account() {
      return intent;
    },
    async find_receipt() {
      return null;
    },
    async list_watches() {
      return { watches: [], cursor: null };
    },
    async has_confirmed_send(blockHash) {
      return committed_hashes.has(blockHash);
    },
    async commit_transition(transition) {
      commit_count += 1;
      confirmed_amount = transition.transfer.amountRaw;
      committed_hashes.add(transition.transfer.blockHash);
      intent = transition.intent;
    },
  };

  return {
    commit_count() {
      return commit_count;
    },
    committed_hashes,
    confirmed_amount() {
      return confirmed_amount;
    },
    received_amount() {
      return intent.receivedAmountRaw;
    },
    runtime: {
      ...runtime,
      now() {
        return 1_000;
      },
      random_id() {
        return "id";
      },
      random_bytes(length) {
        return new Uint8Array(length);
      },
      async sha256(value) {
        return value;
      },
    },
  };
}

function confirmed_send(amount: string): ConfirmedNanoSend {
  return {
    version: 1,
    blockHash: amount.padStart(64, "0"),
    sourceAccount: account,
    destinationAccount: account,
    amountRaw: amount,
    nodeObservedAt: new Date(1_000).toISOString(),
    observerObservedAt: new Date(2_000).toISOString(),
  };
}
