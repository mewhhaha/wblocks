import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { reader } from "@mewhhaha/typeclasses/reader";
import { writer_cell } from "@mewhhaha/typeclasses/writer";
import {
  default_intent_ttl_ms,
  late_payment_watch_ms,
} from "./domain.ts";

export type ReceiptPolicy = {
  readonly defaultIntentTtlMs: number;
  readonly latePaymentWatchMs: number;
};

export const receiptPolicy = reader<"nano-receipt-policy", ReceiptPolicy>();

export const defaultReceiptPolicy: ReceiptPolicy = {
  defaultIntentTtlMs: default_intent_ttl_ms,
  latePaymentWatchMs: late_payment_watch_ms,
};

export type ReceiptAuditEvent =
  | { readonly type: "nano.intent_created"; readonly intentId: string }
  | { readonly type: "nano.payment_recorded"; readonly intentId: string; readonly blockHash: string }
  | { readonly type: "nano.payment_ignored"; readonly blockHash: string; readonly reason: "duplicate" | "not_watched" };

export const receiptAudit = writer_cell<
  "nano-receipt-audit",
  AsArray,
  ReceiptAuditEvent
>();

export function receipt_audit_output(event: ReceiptAuditEvent) {
  return ArrayT([event]);
}
