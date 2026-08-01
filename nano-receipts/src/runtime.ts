import type { PaymentWatchPage } from "nano-protocol";
import type { ReceiptRepositoryRuntime } from "./capabilities.ts";
import type {
  PaymentIntentStatus,
  PaymentReceipt,
  ReceiptTransfer,
} from "./contracts.ts";
import type {
  PaymentTransition,
  StoredPaymentIntent,
} from "./domain.ts";

type IntentRow = {
  id: string;
  idempotency_key: string;
  requested_expires_at: string | null;
  external_reference: string;
  destination_account: string;
  expected_amount_raw: string;
  received_amount_raw: string;
  status: PaymentIntentStatus;
  created_at: string;
  expires_at: string;
  watch_until: string;
  completed_at: string | null;
};

type TransferRow = {
  block_hash: string;
  source_account: string;
  amount_raw: string;
  observed_at: string;
};

type ExistsRow = { present: number };

export function create_receipt_runtime(
  database: D1Database,
): ReceiptRepositoryRuntime {
  return {
    async create_intent(intent) {
      await database.prepare(
        `INSERT INTO payment_intents (
           id, idempotency_key, requested_expires_at, external_reference, destination_account,
           expected_amount_raw, received_amount_raw, status, created_at,
           expires_at, watch_until
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`,
      ).bind(
        intent.id,
        intent.idempotencyKey,
        intent.requestedExpiresAt,
        intent.externalReference,
        intent.destinationAccount,
        intent.expectedAmountRaw,
        intent.receivedAmountRaw,
        intent.status,
        intent.createdAt,
        intent.expiresAt,
        intent.watchUntil,
      ).run();

      const row = await database.prepare(
        `${intent_select()} WHERE idempotency_key = ?`,
      ).bind(intent.idempotencyKey).first<IntentRow>();

      if (row !== null) {
        const stored = stored_intent(row);

        if (stored.id === intent.id) {
          return { status: "created", intent: stored };
        }

        if (same_create_request(stored, intent)) {
          return { status: "existing", intent: stored };
        }

        return { status: "idempotency_conflict" };
      }

      const account = await database.prepare(
        "SELECT 1 AS present FROM payment_intents WHERE destination_account = ?",
      ).bind(intent.destinationAccount).first<ExistsRow>();

      if (account !== null) {
        return { status: "destination_account_in_use" };
      }

      throw new Error(
        `intent ${intent.id} was not created and no uniqueness conflict was found`,
      );
    },

    async find_intent(intentId) {
      const row = await database.prepare(
        `${intent_select()} WHERE id = ?`,
      ).bind(intentId).first<IntentRow>();

      if (row === null) {
        return null;
      }

      return stored_intent(row);
    },

    async find_intent_by_account(destinationAccount, observedAt) {
      const row = await database.prepare(
        `${intent_select()}
         WHERE destination_account = ? AND watch_until >= ?`,
      ).bind(destinationAccount, observedAt).first<IntentRow>();

      if (row === null) {
        return null;
      }

      return stored_intent(row);
    },

    async find_receipt(intentId) {
      const row = await database.prepare(
        `${intent_select()}
         WHERE id = ? AND status IN ('paid', 'paid_late')`,
      ).bind(intentId).first<IntentRow>();

      if (row === null || row.completed_at === null) {
        return null;
      }

      const transfer_rows = await database.prepare(
        `SELECT block_hash, source_account, amount_raw, observed_at
         FROM confirmed_sends
         WHERE intent_id = ?
         ORDER BY observed_at, block_hash`,
      ).bind(intentId).all<TransferRow>();

      const transfers = transfer_rows.results.map(receipt_transfer);
      return payment_receipt(row, transfers);
    },

    async list_watches(cursor, timestamp) {
      let statement = database.prepare(
        `SELECT id, destination_account, expires_at, watch_until
         FROM payment_intents
         WHERE watch_until >= ? AND status NOT IN ('paid', 'paid_late')
         ORDER BY destination_account
         LIMIT 101`,
      ).bind(timestamp);

      if (cursor !== null) {
        statement = database.prepare(
          `SELECT id, destination_account, expires_at, watch_until
           FROM payment_intents
           WHERE watch_until >= ?
             AND status NOT IN ('paid', 'paid_late')
             AND destination_account > ?
           ORDER BY destination_account
           LIMIT 101`,
        ).bind(timestamp, cursor);
      }

      const rows = await statement.all<{
        id: string;
        destination_account: string;
        expires_at: string;
        watch_until: string;
      }>();
      const page_rows = rows.results.slice(0, 100);
      let next_cursor: string | null = null;

      if (rows.results.length > 100) {
        const last = page_rows.at(-1);

        if (last !== undefined) {
          next_cursor = last.destination_account;
        }
      }

      return {
        watches: page_rows.map((row) => ({
          intentId: row.id,
          destinationAccount: row.destination_account,
          expiresAt: row.expires_at,
          watchUntil: row.watch_until,
        })),
        cursor: next_cursor,
      } satisfies PaymentWatchPage;
    },

    async has_confirmed_send(blockHash) {
      const row = await database.prepare(
        "SELECT 1 AS present FROM confirmed_sends WHERE block_hash = ?",
      ).bind(blockHash).first<ExistsRow>();
      return row !== null;
    },

    async commit_transition(transition) {
      await commit_transition(database, transition);
    },
  };
}

async function commit_transition(
  database: D1Database,
  transition: PaymentTransition,
): Promise<void> {
  await database.batch([
    database.prepare(
      `INSERT INTO confirmed_sends (
         block_hash, intent_id, source_account, destination_account,
         amount_raw, observed_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (block_hash) DO NOTHING`,
    ).bind(
      transition.transfer.blockHash,
      transition.intent.id,
      transition.transfer.sourceAccount,
      transition.intent.destinationAccount,
      transition.transfer.amountRaw,
      transition.transfer.observedAt,
    ),
    database.prepare(
      `UPDATE payment_intents
       SET received_amount_raw = ?, status = ?, completed_at = ?
       WHERE id = ? AND changes() = 1`,
    ).bind(
      transition.intent.receivedAmountRaw,
      transition.intent.status,
      transition.completedAt,
      transition.intent.id,
    ),
  ]);
}

function intent_select(): string {
  return `SELECT id, idempotency_key, requested_expires_at, external_reference,
                 destination_account, expected_amount_raw,
                 received_amount_raw, status, created_at, expires_at,
                 watch_until, completed_at
          FROM payment_intents`;
}

function stored_intent(row: IntentRow): StoredPaymentIntent {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    requestedExpiresAt: row.requested_expires_at,
    externalReference: row.external_reference,
    destinationAccount: row.destination_account,
    expectedAmountRaw: row.expected_amount_raw,
    receivedAmountRaw: row.received_amount_raw,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    watchUntil: row.watch_until,
  };
}

function same_create_request(
  stored: StoredPaymentIntent,
  proposed: StoredPaymentIntent,
): boolean {
  return stored.externalReference === proposed.externalReference
    && stored.destinationAccount === proposed.destinationAccount
    && stored.expectedAmountRaw === proposed.expectedAmountRaw
    && stored.requestedExpiresAt === proposed.requestedExpiresAt;
}

function receipt_transfer(row: TransferRow): ReceiptTransfer {
  return {
    blockHash: row.block_hash,
    sourceAccount: row.source_account,
    amountRaw: row.amount_raw,
    observedAt: row.observed_at,
  };
}

function payment_receipt(
  row: IntentRow,
  transfers: readonly ReceiptTransfer[],
): PaymentReceipt {
  if (row.completed_at === null) {
    throw new Error(`paid intent ${row.id} has no completion timestamp`);
  }

  if (row.status !== "paid" && row.status !== "paid_late") {
    throw new Error(`intent ${row.id} has non-receipt status ${row.status}`);
  }

  return {
    id: `nano:${row.id}`,
    intentId: row.id,
    expectedAmountRaw: row.expected_amount_raw,
    receivedAmountRaw: row.received_amount_raw,
    status: row.status,
    completedAt: row.completed_at,
    transfers,
  };
}
