import {
  Effect,
  type Operation,
  type TaggedOperation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";
import type {
  ConfirmedNanoSend,
  PaymentWatchPage,
} from "nano-protocol";
import type {
  BlockObservation,
  NanoNodeVersion,
  ReceivableSend,
} from "./domain.ts";

export type ListReceiptWatches =
  & Operation<PaymentWatchPage>
  & readonly ["nano.observer.receipts.list_watches", { readonly cursor: string | null }];
export type PublishConfirmedSend =
  & Operation<void>
  & readonly ["nano.observer.queue.publish", { readonly send: ConfirmedNanoSend }];
export type GetNodeVersion =
  & Operation<NanoNodeVersion>
  & readonly ["nano.observer.node.version"];
export type GetReceivableSends =
  & Operation<readonly ReceivableSend[]>
  & readonly ["nano.observer.node.receivable", { readonly accounts: readonly string[] }];
export type GetBlockObservations =
  & Operation<ReadonlyMap<string, BlockObservation>>
  & readonly ["nano.observer.node.blocks_info", { readonly hashes: readonly string[] }];
export type LoadReconciliationCursor =
  & Operation<string | null>
  & readonly ["nano.observer.state.load_cursor"];
export type StoreReconciliationCursor =
  & Operation<void>
  & readonly ["nano.observer.state.store_cursor", { readonly cursor: string | null }];
export type SyncSubscription =
  & Operation<void>
  & readonly ["nano.observer.websocket.sync", { readonly accounts: readonly string[] }];

export type ReceiptRpcCapability = ListReceiptWatches;
export type ConfirmationQueueCapability = PublishConfirmedSend;
export type NanoNodeCapability =
  | GetBlockObservations
  | GetNodeVersion
  | GetReceivableSends;
export type ReconciliationStateCapability =
  | LoadReconciliationCursor
  | StoreReconciliationCursor;
export type WebSocketCapability = SyncSubscription;
export type ObserverCapability =
  | ConfirmationQueueCapability
  | NanoNodeCapability
  | ReceiptRpcCapability
  | ReconciliationStateCapability
  | WebSocketCapability;

export type ReceiptRpcRuntime = {
  list_receipt_watches(cursor: string | null): Promise<PaymentWatchPage>;
};
export type ConfirmationQueueRuntime = {
  publish_confirmed_send(send: ConfirmedNanoSend): Promise<void>;
};
export type NanoNodeRuntime = {
  get_node_version(): Promise<NanoNodeVersion>;
  get_receivable_sends(accounts: readonly string[]): Promise<readonly ReceivableSend[]>;
  get_block_observations(hashes: readonly string[]): Promise<ReadonlyMap<string, BlockObservation>>;
};
export type ReconciliationStateRuntime = {
  load_reconciliation_cursor(): Promise<string | null>;
  store_reconciliation_cursor(cursor: string | null): Promise<void>;
};
export type WebSocketRuntime = {
  sync_subscription(accounts: readonly string[]): Promise<void>;
};
export type ObserverRuntime =
  & ConfirmationQueueRuntime
  & NanoNodeRuntime
  & ReceiptRpcRuntime
  & ReconciliationStateRuntime
  & WebSocketRuntime;

type WithoutReceiptRpcCapability<requirements> =
  requirements extends ReceiptRpcCapability ? never : requirements;
type WithoutConfirmationQueueCapability<requirements> =
  requirements extends ConfirmationQueueCapability ? never : requirements;
type WithoutNanoNodeCapability<requirements> =
  requirements extends NanoNodeCapability ? never : requirements;
type WithoutReconciliationStateCapability<requirements> =
  requirements extends ReconciliationStateCapability ? never : requirements;
type WithoutWebSocketCapability<requirements> =
  requirements extends WebSocketCapability ? never : requirements;

const get_node_version_operation = Effect.operation<NanoNodeVersion>()([
  "nano.observer.node.version",
]);
const load_reconciliation_cursor_operation = Effect.operation<string | null>()([
  "nano.observer.state.load_cursor",
]);

export function list_receipt_watches(cursor: string | null) {
  return Effect.send<ListReceiptWatches>([
    "nano.observer.receipts.list_watches",
    { cursor },
  ]);
}

export function publish_confirmed_send(send: ConfirmedNanoSend) {
  return Effect.send<PublishConfirmedSend>([
    "nano.observer.queue.publish",
    { send },
  ]);
}

export function get_node_version() {
  return Effect.send(get_node_version_operation);
}

export function get_receivable_sends(accounts: readonly string[]) {
  return Effect.send<GetReceivableSends>([
    "nano.observer.node.receivable",
    { accounts },
  ]);
}

export function get_block_observations(hashes: readonly string[]) {
  return Effect.send<GetBlockObservations>([
    "nano.observer.node.blocks_info",
    { hashes },
  ]);
}

export function load_reconciliation_cursor() {
  return Effect.send(load_reconciliation_cursor_operation);
}

export function store_reconciliation_cursor(cursor: string | null) {
  return Effect.send<StoreReconciliationCursor>([
    "nano.observer.state.store_cursor",
    { cursor },
  ]);
}

export function sync_subscription(accounts: readonly string[]) {
  return Effect.send<SyncSubscription>([
    "nano.observer.websocket.sync",
    { accounts },
  ]);
}

export function run_receipt_rpc_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: ReceiptRpcRuntime,
): Effect<WithoutReceiptRpcCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  if (operation === "nano.observer.receipts.list_watches") {
    const [, input] = effect[1] as ListReceiptWatches;
    return run_as_task(
      effect,
      () => runtime.list_receipt_watches(input.cursor),
      (program) => run_receipt_rpc_capabilities(program, runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutReceiptRpcCapability<requirements>,
    (value) => run_receipt_rpc_capabilities(effect[2](value), runtime),
  );
}

export function run_confirmation_queue_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: ConfirmationQueueRuntime,
): Effect<WithoutConfirmationQueueCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  if (operation === "nano.observer.queue.publish") {
    const [, input] = effect[1] as PublishConfirmedSend;
    return run_as_task(
      effect,
      () => runtime.publish_confirmed_send(input.send),
      (program) => run_confirmation_queue_capabilities(program, runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutConfirmationQueueCapability<requirements>,
    (value) => run_confirmation_queue_capabilities(effect[2](value), runtime),
  );
}

export function run_nano_node_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: NanoNodeRuntime,
): Effect<WithoutNanoNodeCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  switch (operation) {
    case "nano.observer.node.version":
      return run_as_task(
        effect,
        () => runtime.get_node_version(),
        (program) => run_nano_node_capabilities(program, runtime),
      );
    case "nano.observer.node.receivable": {
      const [, input] = effect[1] as GetReceivableSends;
      return run_as_task(
        effect,
        () => runtime.get_receivable_sends(input.accounts),
        (program) => run_nano_node_capabilities(program, runtime),
      );
    }
    case "nano.observer.node.blocks_info": {
      const [, input] = effect[1] as GetBlockObservations;
      return run_as_task(
        effect,
        () => runtime.get_block_observations(input.hashes),
        (program) => run_nano_node_capabilities(program, runtime),
      );
    }
  }

  return Effect.suspend(
    effect[1] as WithoutNanoNodeCapability<requirements>,
    (value) => run_nano_node_capabilities(effect[2](value), runtime),
  );
}

export function run_reconciliation_state_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: ReconciliationStateRuntime,
): Effect<WithoutReconciliationStateCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  if (operation === "nano.observer.state.load_cursor") {
    return run_as_task(
      effect,
      () => runtime.load_reconciliation_cursor(),
      (program) => run_reconciliation_state_capabilities(program, runtime),
    );
  }

  if (operation === "nano.observer.state.store_cursor") {
    const [, input] = effect[1] as StoreReconciliationCursor;
    return run_as_task(
      effect,
      () => runtime.store_reconciliation_cursor(input.cursor),
      (program) => run_reconciliation_state_capabilities(program, runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutReconciliationStateCapability<requirements>,
    (value) => run_reconciliation_state_capabilities(effect[2](value), runtime),
  );
}

export function run_websocket_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: WebSocketRuntime,
): Effect<WithoutWebSocketCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  const [operation] = effect[1] as TaggedOperation;

  if (operation === "nano.observer.websocket.sync") {
    const [, input] = effect[1] as SyncSubscription;
    return run_as_task(
      effect,
      () => runtime.sync_subscription(input.accounts),
      (program) => run_websocket_capabilities(program, runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutWebSocketCapability<requirements>,
    (value) => run_websocket_capabilities(effect[2](value), runtime),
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
