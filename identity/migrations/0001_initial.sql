PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  email_verified_at INTEGER,
  passkey_verified_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX sessions_user_active
ON sessions (user_id, revoked_at, expires_at);

CREATE TABLE user_event_outbox (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type = 'user.deleted'),
  user_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  delivered_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX user_event_outbox_pending
ON user_event_outbox (delivered_at, occurred_at);
