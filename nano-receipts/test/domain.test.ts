import { check, array_arbitrary, integer_arbitrary } from "@mewhhaha/typeclasses/quickcheck";
import { describe, expect, it } from "vitest";
import type { ConfirmedNanoSend } from "nano-protocol";
import {
  apply_confirmed_send,
  create_stored_intent,
  type ParsedCreatePaymentIntent,
} from "../src/domain.ts";

const destination =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const source = destination;
const request: ParsedCreatePaymentIntent = {
  idempotencyKey: "checkout-1",
  externalReference: "order-1",
  destinationAccount: destination,
  expectedAmountRaw: "10",
  expiresAt: null,
};

describe("Nano payment transitions", () => {
  it("accumulates partial payments until the expected amount is reached", () => {
    const intent = create_stored_intent("intent-1", request, 0);
    const first = apply_confirmed_send(intent, confirmed_send("1", "4", 1_000));
    const second = apply_confirmed_send(first.intent, confirmed_send("2", "6", 2_000));

    expect(first.intent.status).toBe("pending");
    expect(first.intent.receivedAmountRaw).toBe("4");
    expect(second.intent.status).toBe("paid");
    expect(second.intent.receivedAmountRaw).toBe("10");
  });

  it("preserves an overpayment in the receipt total", () => {
    const intent = create_stored_intent("intent-1", request, 0);
    const transition = apply_confirmed_send(
      intent,
      confirmed_send("1", "12", 1_000),
    );

    expect(transition.intent.status).toBe("paid");
    expect(transition.intent.receivedAmountRaw).toBe("12");
  });

  it("classifies a payment observed after expiration as paid late", () => {
    const intent = create_stored_intent("intent-1", request, 0);
    const transition = apply_confirmed_send(
      intent,
      confirmed_send("1", "10", Date.parse(intent.expiresAt)),
    );

    expect(transition.intent.status).toBe("paid_late");
  });

  it("uses the observer time when the Nano node has no local timestamp", () => {
    const intent = create_stored_intent("intent-1", request, 0);
    const event = confirmed_send("1", "10", 1_000);
    const transition = apply_confirmed_send(intent, {
      ...event,
      nodeObservedAt: null,
    });

    expect(transition.completedAt).toBe(event.observerObservedAt);
  });

  it("matches the exact sum for every generated transfer sequence", () => {
    const report = check({
      arbitrary: array_arbitrary(integer_arbitrary({ min: 1, max: 1_000 }), {
        min_length: 1,
        max_length: 30,
      }),
      seed: 20260802,
      iterations: 250,
      property: (amounts) => {
        let intent = create_stored_intent("intent-1", {
          ...request,
          expectedAmountRaw: "340282366920938463463374607431768211455",
        }, 0);
        let expected = 0n;

        for (const [index, amount] of amounts.entries()) {
          expected += BigInt(amount);
          intent = apply_confirmed_send(
            intent,
            confirmed_send(String(index).padStart(64, "0"), String(amount), index),
          ).intent;
        }

        return intent.receivedAmountRaw === expected.toString();
      },
    });

    expect(report.iterations).toBe(250);
  });
});

function confirmed_send(
  hash_seed: string,
  amountRaw: string,
  timestamp: number,
): ConfirmedNanoSend {
  return {
    version: 1,
    blockHash: hash_seed.padStart(64, "0").slice(-64),
    sourceAccount: source,
    destinationAccount: destination,
    amountRaw,
    nodeObservedAt: new Date(timestamp).toISOString(),
    observerObservedAt: new Date(timestamp + 1).toISOString(),
  };
}
