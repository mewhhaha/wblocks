import { Left } from "@mewhhaha/typeclasses/either";
import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import { fail, type Fails } from "@mewhhaha/typeclasses/except";
import type {
  ConfirmedNanoSend,
  PaymentWatch,
  PaymentWatchPage,
} from "nano-protocol";
import type { SystemCapability } from "typeclasses/system";
import { now } from "typeclasses/system";
import {
  get_block_observations,
  get_node_version,
  get_receivable_sends,
  list_receipt_watches,
  load_reconciliation_cursor,
  publish_confirmed_send,
  store_reconciliation_cursor,
  sync_subscription,
  type ObserverCapability,
} from "./capabilities.ts";
import { confirmed_send_from_reconciliation } from "./domain.ts";
import {
  observerAudit,
  observer_audit_output,
  observerConfig,
  observerPolicy,
} from "./effects.ts";

export type ObserverFailure =
  | readonly ["network_mismatch", string, string]
  | readonly ["node_version_unsupported", number]
  | readonly ["reconciliation_inconsistent", string];

export type ObserverRequirements =
  | Fails<ObserverFailure>
  | ObserverCapability
  | SystemCapability
  | Uses<typeof observerAudit>
  | Uses<typeof observerConfig>
  | Uses<typeof observerPolicy>;

const ObserverProgram = Program.scope<ObserverRequirements>();

export function observer_cycle_program() {
  return ObserverProgram(function* () {
    const expected_network = yield* observerConfig.asks((config) => config.expectedNetwork);
    const version = yield* get_node_version();

    if (version.network !== expected_network) {
      return yield* fail<ObserverFailure>([
        "network_mismatch",
        expected_network,
        version.network,
      ]);
    }

    if (version.majorVersion < 28) {
      return yield* fail<ObserverFailure>([
        "node_version_unsupported",
        version.majorVersion,
      ]);
    }

    const watches = yield* load_all_watches();
    const accounts = watches.map((watch) => watch.destinationAccount);
    yield* sync_subscription(accounts);

    const cursor = yield* load_reconciliation_cursor();
    const ordered = rotate_after_cursor(watches, cursor);
    const batch_size = yield* observerPolicy.asks((policy) => policy.accountBatchSize);
    const maximum_transfers = yield* observerPolicy.asks(
      (policy) => policy.maximumTransfersPerCycle,
    );
    const timestamp = yield* now();
    const observed_at = new Date(timestamp).toISOString();
    let published = 0;
    let last_account: string | null = null;

    for (let offset = 0; offset < ordered.length; offset += batch_size) {
      if (published >= maximum_transfers) {
        break;
      }

      const batch = ordered.slice(offset, offset + batch_size);
      const batch_accounts = batch.map((watch) => watch.destinationAccount);
      const receivable = yield* get_receivable_sends(batch_accounts);
      const remaining = maximum_transfers - published;
      const selected = receivable.slice(0, remaining);

      if (selected.length > 0) {
        const observations = yield* get_block_observations(
          selected.map((send) => send.blockHash),
        );

        for (const send of selected) {
          const observation = observations.get(send.blockHash.toUpperCase());

          if (observation === undefined) {
            return yield* fail<ObserverFailure>([
              "reconciliation_inconsistent",
              send.blockHash,
            ]);
          }

          const decoded = confirmed_send_from_reconciliation(
            send,
            observation,
            observed_at,
          ).value();

          if (Left.is(decoded)) {
            const [, failure] = decoded;
            return yield* fail<ObserverFailure>([
              "reconciliation_inconsistent",
              failure.message,
            ]);
          }

          const [, confirmed_send] = decoded;
          yield* publish_confirmed_send(confirmed_send);
          yield* observerAudit.tell(observer_audit_output({
            type: "nano.observer_confirmation",
            blockHash: confirmed_send.blockHash,
            source: "reconciliation",
          }));
          published += 1;
        }
      }

      const last = batch.at(-1);

      if (last !== undefined) {
        last_account = last.destinationAccount;
      }
    }

    if (last_account === ordered.at(-1)?.destinationAccount) {
      last_account = null;
    }

    yield* store_reconciliation_cursor(last_account);
    yield* observerAudit.tell(observer_audit_output({
      type: "nano.observer_subscription",
      accounts: accounts.length,
    }));
    yield* observerAudit.tell(observer_audit_output({
      type: "nano.observer_cycle",
      accounts: accounts.length,
      transfers: published,
    }));
    return { accounts: accounts.length, transfers: published, network: version.network };
  });
}

export function websocket_confirmation_program(send: ConfirmedNanoSend) {
  return ObserverProgram(function* () {
    yield* publish_confirmed_send(send);
    yield* observerAudit.tell(observer_audit_output({
      type: "nano.observer_confirmation",
      blockHash: send.blockHash,
      source: "websocket",
    }));
  });
}

function load_all_watches() {
  return ObserverProgram(function* () {
    const watches: PaymentWatch[] = [];
    let cursor: string | null = null;

    do {
      const page: PaymentWatchPage = yield* list_receipt_watches(cursor);
      watches.push(...page.watches);
      cursor = page.cursor;
    } while (cursor !== null);

    return watches;
  });
}

function rotate_after_cursor(
  watches: readonly PaymentWatch[],
  cursor: string | null,
): readonly PaymentWatch[] {
  if (cursor === null) {
    return watches;
  }

  const index = watches.findIndex((watch) => watch.destinationAccount > cursor);

  if (index < 0) {
    return watches;
  }

  return [...watches.slice(index), ...watches.slice(0, index)];
}
