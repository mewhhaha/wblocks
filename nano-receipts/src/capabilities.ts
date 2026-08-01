import {
  Effect,
  type Operation,
  type TaggedOperation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import type { MaybeValue } from "@mewhhaha/typeclasses/maybe";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";
import type { PaymentWatchPage } from "nano-protocol";
import { from_nullable_task } from "typeclasses/task";
import type { PaymentReceipt } from "./contracts.ts";
import type {
  PaymentTransition,
  StoredPaymentIntent,
} from "./domain.ts";

export type CreateIntentRecordResult =
  | { readonly status: "created"; readonly intent: StoredPaymentIntent }
  | { readonly status: "existing"; readonly intent: StoredPaymentIntent }
  | { readonly status: "idempotency_conflict" }
  | { readonly status: "destination_account_in_use" };

export type CreateIntentRecord =
  & Operation<CreateIntentRecordResult>
  & readonly ["nano.receipts.create_intent", { readonly intent: StoredPaymentIntent }];
export type FindIntent =
  & Operation<MaybeValue<StoredPaymentIntent>>
  & readonly ["nano.receipts.find_intent", { readonly intentId: string }];
export type FindIntentByAccount =
  & Operation<MaybeValue<StoredPaymentIntent>>
  & readonly ["nano.receipts.find_intent_by_account", { readonly destinationAccount: string; readonly observedAt: string }];
export type FindReceipt =
  & Operation<MaybeValue<PaymentReceipt>>
  & readonly ["nano.receipts.find_receipt", { readonly intentId: string }];
export type ListWatches =
  & Operation<PaymentWatchPage>
  & readonly ["nano.receipts.list_watches", { readonly cursor: string | null; readonly now: string }];
export type HasConfirmedSend =
  & Operation<boolean>
  & readonly ["nano.receipts.has_confirmed_send", { readonly blockHash: string }];
export type CommitPaymentTransition =
  & Operation<void>
  & readonly ["nano.receipts.commit_transition", { readonly transition: PaymentTransition }];

export type ReceiptRepositoryCapability =
  | CommitPaymentTransition
  | CreateIntentRecord
  | FindIntent
  | FindIntentByAccount
  | FindReceipt
  | HasConfirmedSend
  | ListWatches;

export type ReceiptRepositoryRuntime = {
  create_intent(intent: StoredPaymentIntent): Promise<CreateIntentRecordResult>;
  find_intent(intentId: string): Promise<StoredPaymentIntent | null>;
  find_intent_by_account(destinationAccount: string, observedAt: string): Promise<StoredPaymentIntent | null>;
  find_receipt(intentId: string): Promise<PaymentReceipt | null>;
  list_watches(cursor: string | null, now: string): Promise<PaymentWatchPage>;
  has_confirmed_send(blockHash: string): Promise<boolean>;
  commit_transition(transition: PaymentTransition): Promise<void>;
};

type WithoutReceiptRepository<requirements> =
  requirements extends ReceiptRepositoryCapability ? never : requirements;

export function create_intent_record(intent: StoredPaymentIntent) {
  return Effect.send<CreateIntentRecord>([
    "nano.receipts.create_intent",
    { intent },
  ]);
}

export function find_intent(intentId: string) {
  return Effect.send<FindIntent>([
    "nano.receipts.find_intent",
    { intentId },
  ]);
}

export function find_intent_by_account(
  destinationAccount: string,
  observedAt: string,
) {
  return Effect.send<FindIntentByAccount>([
    "nano.receipts.find_intent_by_account",
    { destinationAccount, observedAt },
  ]);
}

export function find_receipt(intentId: string) {
  return Effect.send<FindReceipt>([
    "nano.receipts.find_receipt",
    { intentId },
  ]);
}

export function list_watches(cursor: string | null, timestamp: string) {
  return Effect.send<ListWatches>([
    "nano.receipts.list_watches",
    { cursor, now: timestamp },
  ]);
}

export function has_confirmed_send(blockHash: string) {
  return Effect.send<HasConfirmedSend>([
    "nano.receipts.has_confirmed_send",
    { blockHash },
  ]);
}

export function commit_payment_transition(transition: PaymentTransition) {
  return Effect.send<CommitPaymentTransition>([
    "nano.receipts.commit_transition",
    { transition },
  ]);
}

export function run_receipt_repository<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: ReceiptRepositoryRuntime,
): Effect<WithoutReceiptRepository<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "nano.receipts.create_intent": {
      const [, input] = effect[1] as CreateIntentRecord;
      return run_as_task(effect, () => runtime.create_intent(input.intent), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.find_intent": {
      const [, input] = effect[1] as FindIntent;
      return run_nullable_as_task(effect, () => runtime.find_intent(input.intentId), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.find_intent_by_account": {
      const [, input] = effect[1] as FindIntentByAccount;
      return run_nullable_as_task(effect, () => runtime.find_intent_by_account(input.destinationAccount, input.observedAt), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.find_receipt": {
      const [, input] = effect[1] as FindReceipt;
      return run_nullable_as_task(effect, () => runtime.find_receipt(input.intentId), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.list_watches": {
      const [, input] = effect[1] as ListWatches;
      return run_as_task(effect, () => runtime.list_watches(input.cursor, input.now), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.has_confirmed_send": {
      const [, input] = effect[1] as HasConfirmedSend;
      return run_as_task(effect, () => runtime.has_confirmed_send(input.blockHash), (program) => run_receipt_repository(program, runtime));
    }
    case "nano.receipts.commit_transition": {
      const [, input] = effect[1] as CommitPaymentTransition;
      return run_as_task(effect, () => runtime.commit_transition(input.transition), (program) => run_receipt_repository(program, runtime));
    }
  }

  return Effect.suspend(
    effect[1] as WithoutReceiptRepository<requirements>,
    (value) => run_receipt_repository(effect[2](value), runtime),
  );
}

function run_as_task<requirements, next_requirements, output>(
  effect: Effect<requirements, output> & { readonly 0: "impure" },
  execute: () => Promise<unknown>,
  resume: (effect: Effect<requirements, output>) => Effect<next_requirements, output>,
): Effect<next_requirements | Uses<AsTask>, output> {
  return Effect.bind(
    Effect.lift(from_fn(execute)),
    (value) => resume(effect[2](value)),
  );
}

function run_nullable_as_task<requirements, next_requirements, output>(
  effect: Effect<requirements, output> & { readonly 0: "impure" },
  execute: () => Promise<unknown | null | undefined>,
  resume: (effect: Effect<requirements, output>) => Effect<next_requirements, output>,
): Effect<next_requirements | Uses<AsTask>, output> {
  return Effect.bind(
    Effect.lift(from_nullable_task(execute)),
    (value) => resume(effect[2](value)),
  );
}
