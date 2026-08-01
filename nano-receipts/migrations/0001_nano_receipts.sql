CREATE TABLE payment_intents (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  requested_expires_at TEXT,
  external_reference TEXT NOT NULL,
  destination_account TEXT NOT NULL UNIQUE,
  expected_amount_raw TEXT NOT NULL,
  received_amount_raw TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'expired', 'paid', 'paid_late')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  watch_until TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX payment_intents_watch
ON payment_intents (watch_until, destination_account);

CREATE TABLE confirmed_sends (
  block_hash TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES payment_intents(id) ON DELETE CASCADE,
  source_account TEXT NOT NULL,
  destination_account TEXT NOT NULL,
  amount_raw TEXT NOT NULL,
  observed_at TEXT NOT NULL
);

CREATE INDEX confirmed_sends_intent
ON confirmed_sends (intent_id, observed_at, block_hash);
