import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import type { ValidationValue } from "@mewhhaha/typeclasses/validation";
import {
  add_raw_amounts,
  parse_nano_account,
  parse_positive_raw_amount,
  raw_amount_reaches,
  type ConfirmedNanoSend,
} from "nano-protocol";
import { FieldValidation, type FieldIssue } from "typeclasses/validation";
import type {
  PaymentIntent,
  PaymentIntentStatus,
  ReceiptTransfer,
} from "./contracts.ts";

export const default_intent_ttl_ms = 15 * 60 * 1_000;
export const late_payment_watch_ms = 7 * 24 * 60 * 60 * 1_000;

export type ParsedCreatePaymentIntent = {
  readonly idempotencyKey: string;
  readonly externalReference: string;
  readonly destinationAccount: string;
  readonly expectedAmountRaw: string;
  readonly expiresAt: number | null;
};

export type StoredPaymentIntent = PaymentIntent & {
  readonly idempotencyKey: string;
  readonly requestedExpiresAt: string | null;
  readonly watchUntil: string;
};

export type PaymentTransition = {
  readonly intent: StoredPaymentIntent;
  readonly transfer: ReceiptTransfer;
  readonly completedAt: string | null;
};

export function parse_create_payment_intent(
  input: unknown,
): ValidationValue<readonly FieldIssue[], ParsedCreatePaymentIntent> {
  if (!is_record(input)) {
    return FieldValidation.Invalid([{
      field: "request",
      message: "must be an object",
    }]);
  }

  return Applicative.lift(
    (idempotencyKey, externalReference, destinationAccount, expectedAmountRaw, expiresAt) => ({
      idempotencyKey,
      externalReference,
      destinationAccount,
      expectedAmountRaw,
      expiresAt,
    }),
    parse_bounded_string("idempotencyKey", input.idempotencyKey, 128),
    parse_bounded_string("externalReference", input.externalReference, 256),
    parse_nano_account("destinationAccount", input.destinationAccount),
    parse_positive_raw_amount("expectedAmountRaw", input.expectedAmountRaw),
    parse_optional_timestamp("expiresAt", input.expiresAt),
  );
}

export function create_stored_intent(
  id: string,
  request: ParsedCreatePaymentIntent,
  timestamp: number,
  default_ttl_ms: number = default_intent_ttl_ms,
  watch_after_expiration_ms: number = late_payment_watch_ms,
): StoredPaymentIntent {
  let expires_at = timestamp + default_ttl_ms;
  let requested_expires_at: string | null = null;

  if (request.expiresAt !== null) {
    expires_at = request.expiresAt;
    requested_expires_at = new Date(request.expiresAt).toISOString();
  }

  return {
    id,
    idempotencyKey: request.idempotencyKey,
    requestedExpiresAt: requested_expires_at,
    externalReference: request.externalReference,
    destinationAccount: request.destinationAccount,
    expectedAmountRaw: request.expectedAmountRaw,
    receivedAmountRaw: "0",
    status: "pending",
    createdAt: new Date(timestamp).toISOString(),
    expiresAt: new Date(expires_at).toISOString(),
    watchUntil: new Date(expires_at + watch_after_expiration_ms).toISOString(),
  };
}

export function effective_intent_status(
  intent: StoredPaymentIntent,
  timestamp: number,
): PaymentIntentStatus {
  if (intent.status !== "pending") {
    return intent.status;
  }

  if (timestamp >= Date.parse(intent.expiresAt)) {
    return "expired";
  }

  return "pending";
}

export function apply_confirmed_send(
  intent: StoredPaymentIntent,
  send: ConfirmedNanoSend,
): PaymentTransition {
  const received_amount = add_raw_amounts(
    intent.receivedAmountRaw,
    send.amountRaw,
  );
  const observed_at = observed_timestamp(send);
  let status: PaymentIntentStatus = effective_intent_status(
    intent,
    Date.parse(observed_at),
  );
  let completed_at: string | null = null;

  if (raw_amount_reaches(received_amount, intent.expectedAmountRaw)) {
    status = "paid";

    if (Date.parse(observed_at) >= Date.parse(intent.expiresAt)) {
      status = "paid_late";
    }

    completed_at = observed_at;
  }

  return {
    intent: {
      ...intent,
      receivedAmountRaw: received_amount,
      status,
    },
    transfer: {
      blockHash: send.blockHash,
      sourceAccount: send.sourceAccount,
      amountRaw: send.amountRaw,
      observedAt: observed_at,
    },
    completedAt: completed_at,
  };
}

export function public_payment_intent(intent: StoredPaymentIntent): PaymentIntent {
  const {
    idempotencyKey: _idempotency_key,
    requestedExpiresAt: _requested_expires_at,
    watchUntil: _watch_until,
    ...public_intent
  } = intent;
  return public_intent;
}

function observed_timestamp(send: ConfirmedNanoSend): string {
  if (send.nodeObservedAt !== null) {
    return send.nodeObservedAt;
  }

  return send.observerObservedAt;
}

function parse_bounded_string(
  field: string,
  value: unknown,
  maximum_length: number,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([{ field, message: "must be a string" }]);
  }

  const normalized = value.trim();

  if (normalized.length === 0) {
    return FieldValidation.Invalid([{ field, message: "must not be empty" }]);
  }

  if (normalized.length > maximum_length) {
    return FieldValidation.Invalid([{
      field,
      message: `must be at most ${maximum_length} characters`,
    }]);
  }

  return FieldValidation.Valid(normalized);
}

function parse_optional_timestamp(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], number | null> {
  if (value === undefined) {
    return FieldValidation.Valid(null);
  }

  if (typeof value !== "string") {
    return FieldValidation.Invalid([{
      field,
      message: "must be an ISO 8601 timestamp",
    }]);
  }

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return FieldValidation.Invalid([{
      field,
      message: `must be an ISO 8601 timestamp, received ${value}`,
    }]);
  }

  return FieldValidation.Valid(timestamp);
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
