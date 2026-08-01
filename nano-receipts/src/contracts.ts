import type { PaymentWatchPage } from "nano-protocol";

export type PaymentIntentStatus = "pending" | "expired" | "paid" | "paid_late";

export type CreatePaymentIntentRequest = {
  readonly idempotencyKey: string;
  readonly externalReference: string;
  readonly destinationAccount: string;
  readonly expectedAmountRaw: string;
  readonly expiresAt?: string;
};

export type PaymentIntent = {
  readonly id: string;
  readonly externalReference: string;
  readonly destinationAccount: string;
  readonly expectedAmountRaw: string;
  readonly receivedAmountRaw: string;
  readonly status: PaymentIntentStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
};

export type ReceiptTransfer = {
  readonly blockHash: string;
  readonly sourceAccount: string;
  readonly amountRaw: string;
  readonly observedAt: string;
};

export type PaymentReceipt = {
  readonly id: string;
  readonly intentId: string;
  readonly expectedAmountRaw: string;
  readonly receivedAmountRaw: string;
  readonly status: "paid" | "paid_late";
  readonly completedAt: string;
  readonly transfers: readonly ReceiptTransfer[];
};

export type CreatePaymentIntentResult =
  | { readonly status: "created"; readonly intent: PaymentIntent }
  | { readonly status: "existing"; readonly intent: PaymentIntent }
  | { readonly status: "invalid_request"; readonly issues: readonly { readonly field: string; readonly message: string }[] }
  | { readonly status: "idempotency_conflict" }
  | { readonly status: "destination_account_in_use" };

export type GetPaymentIntentResult =
  | { readonly status: "found"; readonly intent: PaymentIntent }
  | { readonly status: "not_found" };

export type GetPaymentReceiptResult =
  | { readonly status: "found"; readonly receipt: PaymentReceipt }
  | { readonly status: "not_found" };

export type { PaymentWatchPage };
