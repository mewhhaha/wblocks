PRAGMA foreign_keys = ON;

CREATE TABLE user_handles (
  user_id TEXT PRIMARY KEY,
  webauthn_user_id BLOB NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_handles(user_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  device_type TEXT NOT NULL,
  backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE INDEX passkeys_user_id
ON passkeys (user_id, created_at);

CREATE TABLE ceremonies (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN ('registration', 'login', 'step_up')
  ),
  challenge TEXT NOT NULL,
  user_id TEXT,
  session_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);

CREATE INDEX ceremonies_expiry
ON ceremonies (consumed_at, expires_at);
