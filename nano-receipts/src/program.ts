import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import { fail, type Fails } from "@mewhhaha/typeclasses/except";
import { Just } from "@mewhhaha/typeclasses/maybe";
import type { ConfirmedNanoSend } from "nano-protocol";
import type { SystemCapability } from "typeclasses/system";
import { now, random_id } from "typeclasses/system";
import {
  commit_payment_transition,
  create_intent_record,
  find_intent,
  find_intent_by_account,
  find_receipt,
  has_confirmed_send,
  list_watches,
  type ReceiptRepositoryCapability,
} from "./capabilities.ts";
import type { PaymentReceipt } from "./contracts.ts";
import {
  apply_confirmed_send,
  create_stored_intent,
  effective_intent_status,
  public_payment_intent,
  type ParsedCreatePaymentIntent,
} from "./domain.ts";
import {
  receiptAudit,
  receipt_audit_output,
  receiptPolicy,
} from "./effects.ts";

export type ReceiptFailure =
  | readonly ["destination_account_in_use"]
  | readonly ["idempotency_conflict"]
  | readonly ["invalid_expiration"]
  | readonly ["not_found"];

export type ReceiptRequirements =
  | Fails<ReceiptFailure>
  | ReceiptRepositoryCapability
  | SystemCapability
  | Uses<typeof receiptAudit>
  | Uses<typeof receiptPolicy>;

const ReceiptProgram = Program.scope<ReceiptRequirements>();
const maximum_timestamp_ms = 8_640_000_000_000_000;

export type RecordConfirmedSendResult =
  | { readonly status: "completed" }
  | { readonly status: "duplicate" }
  | { readonly status: "not_watched" }
  | {
    readonly status: "recorded";
    readonly intent: ReturnType<typeof public_payment_intent>;
  };

export function create_payment_intent_program(request: ParsedCreatePaymentIntent) {
  return ReceiptProgram(function* () {
    const timestamp = yield* now();
    let expires_at = timestamp + (yield* receiptPolicy.asks((policy) => policy.defaultIntentTtlMs));

    if (request.expiresAt !== null) {
      expires_at = request.expiresAt;
    }

    const watch_after_expiration_ms = yield* receiptPolicy.asks(
      (policy) => policy.latePaymentWatchMs,
    );

    if (expires_at <= timestamp
      || expires_at > maximum_timestamp_ms - watch_after_expiration_ms) {
      return yield* fail<ReceiptFailure>(["invalid_expiration"]);
    }

    const intent_id = yield* random_id();
    const intent = create_stored_intent(
      intent_id,
      request,
      timestamp,
      expires_at - timestamp,
      watch_after_expiration_ms,
    );
    const result = yield* create_intent_record(intent);

    if (result.status === "idempotency_conflict") {
      return yield* fail<ReceiptFailure>(["idempotency_conflict"]);
    }

    if (result.status === "destination_account_in_use") {
      return yield* fail<ReceiptFailure>(["destination_account_in_use"]);
    }

    if (result.status === "created") {
      yield* receiptAudit.tell(receipt_audit_output({
        type: "nano.intent_created",
        intentId: result.intent.id,
      }));
    }

    return {
      status: result.status,
      intent: public_payment_intent(result.intent),
    };
  });
}

export function get_payment_intent_program(intentId: string) {
  return ReceiptProgram(function* () {
    const optional_intent = yield* find_intent(intentId);
    const intent = optional_intent.value();

    if (!Just.is(intent)) {
      return yield* fail<ReceiptFailure>(["not_found"]);
    }

    const [, stored_intent] = intent;
    const timestamp = yield* now();
    const status = effective_intent_status(stored_intent, timestamp);
    return public_payment_intent({ ...stored_intent, status });
  });
}

export function get_payment_receipt_program(intentId: string) {
  return ReceiptProgram(function* () {
    const optional_receipt = yield* find_receipt(intentId);
    const receipt = optional_receipt.value();

    if (!Just.is(receipt)) {
      return yield* fail<ReceiptFailure>(["not_found"]);
    }

    const [, payment_receipt] = receipt;
    return payment_receipt satisfies PaymentReceipt;
  });
}

export function list_payment_watches_program(cursor: string | null) {
  return ReceiptProgram(function* () {
    const timestamp = yield* now();
    return yield* list_watches(cursor, new Date(timestamp).toISOString());
  });
}

export function record_confirmed_send_program(send: ConfirmedNanoSend) {
  return ReceiptProgram(function* () {
    const duplicate = yield* has_confirmed_send(send.blockHash);

    if (duplicate) {
      yield* receiptAudit.tell(receipt_audit_output({
        type: "nano.payment_ignored",
        blockHash: send.blockHash,
        reason: "duplicate",
      }));
      const result: RecordConfirmedSendResult = { status: "duplicate" };
      return result;
    }

    const optional_intent = yield* find_intent_by_account(
      send.destinationAccount,
      send.observerObservedAt,
    );
    const intent = optional_intent.value();

    if (!Just.is(intent)) {
      yield* receiptAudit.tell(receipt_audit_output({
        type: "nano.payment_ignored",
        blockHash: send.blockHash,
        reason: "not_watched",
      }));
      const result: RecordConfirmedSendResult = { status: "not_watched" };
      return result;
    }

    const [, stored_intent] = intent;

    if (stored_intent.status === "paid" || stored_intent.status === "paid_late") {
      const result: RecordConfirmedSendResult = { status: "completed" };
      return result;
    }

    const transition = apply_confirmed_send(stored_intent, send);
    yield* commit_payment_transition(transition);
    yield* receiptAudit.tell(receipt_audit_output({
      type: "nano.payment_recorded",
      intentId: stored_intent.id,
      blockHash: send.blockHash,
    }));
    const result: RecordConfirmedSendResult = {
      status: "recorded",
      intent: public_payment_intent(transition.intent),
    };
    return result;
  });
}
