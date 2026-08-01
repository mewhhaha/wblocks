import { Left } from "@mewhhaha/typeclasses/either";
import { describe, expect, it } from "vitest";
import type { ConfirmedNanoSend } from "nano-protocol";
import type { ObserverRuntime } from "../src/capabilities.ts";
import {
  decode_block_observations,
  decode_receivable_sends,
  decode_websocket_confirmation,
} from "../src/domain.ts";
import { run_observer_program } from "../src/execution.ts";
import { observer_cycle_program } from "../src/program.ts";

const account =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const block_hash = "A".repeat(64);
const other_block_hash = "B".repeat(64);

describe("Nano observer program", () => {
  it("reconciles a confirmed send missed by the WebSocket", async () => {
    const published: ConfirmedNanoSend[] = [];
    const subscriptions: string[][] = [];
    const runtime = fake_runtime(published, subscriptions);
    const execution = await run_observer_program(
      observer_cycle_program(),
      system_runtime(runtime),
      { expectedNetwork: "live" },
      { accountBatchSize: 100, maximumTransfersPerCycle: 1_000 },
    );

    expect(Left.is(execution.outcome)).toBe(false);
    expect(published).toHaveLength(1);
    expect(published[0]?.blockHash).toBe(block_hash);
    expect(subscriptions).toEqual([[account]]);
  });

  it("stops before subscribing when the node network is wrong", async () => {
    const published: ConfirmedNanoSend[] = [];
    const subscriptions: string[][] = [];
    const runtime = fake_runtime(published, subscriptions);
    runtime.get_node_version = async () => ({ network: "beta", majorVersion: 28 });
    const execution = await run_observer_program(
      observer_cycle_program(),
      system_runtime(runtime),
      { expectedNetwork: "live" },
      { accountBatchSize: 100, maximumTransfersPerCycle: 1_000 },
    );

    expect(Left.is(execution.outcome)).toBe(true);
    expect(published).toEqual([]);
    expect(subscriptions).toEqual([]);
  });
});

describe("Nano WebSocket decoding", () => {
  it("turns a confirmed state send into the normalized queue contract", () => {
    const decoded = decode_websocket_confirmation({
      topic: "confirmation",
      message: {
        account,
        amount: "12",
        hash: block_hash,
        block: {
          subtype: "send",
          link_as_account: account,
        },
        sideband: { local_timestamp: "1" },
      },
    }, new Date(2_000).toISOString()).value();

    expect(Left.is(decoded)).toBe(false);

    if (!Left.is(decoded)) {
      expect(decoded[1]?.nodeObservedAt).toBe(new Date(1_000).toISOString());
    }
  });

  it("ignores a confirmed receive block", () => {
    const decoded = decode_websocket_confirmation({
      topic: "confirmation",
      message: {
        block: { subtype: "receive" },
      },
    }, new Date(2_000).toISOString()).value();

    expect(decoded).toEqual(["Right", null]);
  });
});

describe("Nano reconciliation decoding", () => {
  it("accumulates invalid account, hash, source, and amount fields", () => {
    const decoded = decode_receivable_sends({
      blocks: {
        invalid_destination: {
          invalid_hash: {
            amount: "0",
            source: "invalid_source",
          },
        },
      },
    }).value();

    expect(Left.is(decoded)).toBe(true);

    if (Left.is(decoded)) {
      expect(decoded[1].message).toContain(".hash");
      expect(decoded[1].message).toContain(".source");
      expect(decoded[1].message).toContain("invalid_destination");
      expect(decoded[1].message).toContain(".amount");
    }
  });

  it("normalizes a confirmed block observation", () => {
    const decoded = decode_block_observations({
      blocks: {
        [block_hash.toLowerCase()]: {
          confirmed: "true",
          subtype: "send",
          local_timestamp: "1",
        },
      },
    }).value();

    expect(Left.is(decoded)).toBe(false);

    if (!Left.is(decoded)) {
      const [, observations] = decoded;
      expect(observations.get(block_hash)).toEqual({
        blockHash: block_hash,
        confirmed: true,
        subtype: "send",
        localTimestamp: new Date(1_000).toISOString(),
      });
    }
  });

  it("accumulates invalid confirmation, subtype, and timestamp fields", () => {
    const decoded = decode_block_observations({
      blocks: {
        [block_hash]: {
          confirmed: "unknown",
          subtype: "",
          local_timestamp: "yesterday",
        },
        [other_block_hash]: {
          confirmed: "unknown",
          subtype: "send",
          local_timestamp: "0",
        },
      },
    }).value();

    expect(Left.is(decoded)).toBe(true);

    if (Left.is(decoded)) {
      const [, failure] = decoded;
      expect(failure.message).toContain(".confirmed");
      expect(failure.message).toContain(".subtype");
      expect(failure.message).toContain(".local_timestamp");
      expect(failure.message).toContain(block_hash);
      expect(failure.message).toContain(other_block_hash);
    }
  });
});

function fake_runtime(
  published: ConfirmedNanoSend[],
  subscriptions: string[][],
): ObserverRuntime {
  return {
    async list_receipt_watches(cursor) {
      if (cursor !== null) {
        return { watches: [], cursor: null };
      }

      return {
        watches: [{
          intentId: "intent-1",
          destinationAccount: account,
          expiresAt: new Date(10_000).toISOString(),
          watchUntil: new Date(20_000).toISOString(),
        }],
        cursor: null,
      };
    },
    async publish_confirmed_send(send) {
      published.push(send);
    },
    async get_node_version() {
      return { network: "live", majorVersion: 28 };
    },
    async get_receivable_sends() {
      return [{
        blockHash: block_hash,
        sourceAccount: account,
        destinationAccount: account,
        amountRaw: "12",
      }];
    },
    async get_block_observations() {
      return new Map([[block_hash, {
        blockHash: block_hash,
        confirmed: true,
        subtype: "send",
        localTimestamp: new Date(1_000).toISOString(),
      }]]);
    },
    async load_reconciliation_cursor() {
      return null;
    },
    async store_reconciliation_cursor() {},
    async sync_subscription(accounts) {
      subscriptions.push([...accounts]);
    },
  };
}

function system_runtime(runtime: ObserverRuntime) {
  return {
    ...runtime,
    now() {
      return 2_000;
    },
    random_id() {
      return "id";
    },
    random_bytes(length: number) {
      return new Uint8Array(length);
    },
    async sha256(value: string) {
      return value;
    },
  };
}
