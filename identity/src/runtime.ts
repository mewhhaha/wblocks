import type {
  IdentityEventRuntime,
  IdentityRepositoryRuntime,
  IdentityRuntime,
} from "./capabilities.ts";
import type {
  SessionRecord,
  SessionWithUser,
  UserRecord,
  UserStatus,
} from "./domain.ts";
import type { UserDeletedEvent } from "./contracts.ts";
import { error_message } from "./http.ts";

type UserRow = {
  id: string;
  email: string;
  status: UserStatus;
  created_at: number;
  updated_at: number;
};

type SessionRow = {
  session_id: string;
  session_user_id: string;
  session_created_at: number;
  session_expires_at: number;
  email_verified_at: number | null;
  passkey_verified_at: number | null;
  revoked_at: number | null;
};

type SessionUserRow = SessionRow & UserRow;

type EventRow = {
  id: string;
  user_id: string;
  occurred_at: number;
  attempts: number;
};

export function create_identity_repository_runtime(
  database: D1Database,
): IdentityRepositoryRuntime {
  return {
    now() {
      return Date.now();
    },

    random_id() {
      return crypto.randomUUID();
    },

    random_bytes(length) {
      return crypto.getRandomValues(new Uint8Array(length));
    },

    async sha256(value) {
      const bytes = new TextEncoder().encode(value);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(
        new Uint8Array(digest),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
    },

    async get_or_create_user(email, proposedId, timestamp) {
      await database.prepare(
        `INSERT INTO users (id, email, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)
         ON CONFLICT (email) DO NOTHING`,
      ).bind(proposedId, email, timestamp, timestamp).run();

      const row = await database.prepare(
        `SELECT id, email, status, created_at, updated_at
         FROM users
         WHERE email = ?`,
      ).bind(email).first<UserRow>();

      if (row === null) {
        throw new Error(
          `proposed user ${proposedId} was not created and no user was found`,
        );
      }

      return user_record(row);
    },

    async get_user(id) {
      const row = await database.prepare(
        `SELECT id, email, status, created_at, updated_at
         FROM users
         WHERE id = ?`,
      ).bind(id).first<UserRow>();
      if (row === null) {
        return null;
      }

      return user_record(row);
    },

    async create_session(session) {
      const row = await database.prepare(
        `INSERT INTO sessions
          (id, user_id, token_hash, created_at, expires_at,
           email_verified_at, passkey_verified_at)
         SELECT ?, ?, ?, ?, ?, ?, ?
         FROM users
         WHERE id = ? AND status = 'active'
         RETURNING
           id AS session_id,
           user_id AS session_user_id,
           created_at AS session_created_at,
           expires_at AS session_expires_at,
           email_verified_at,
           passkey_verified_at,
           revoked_at`,
      )
        .bind(
          session.id,
          session.userId,
          session.tokenHash,
          session.createdAt,
          session.expiresAt,
          session.emailVerifiedAt,
          session.passkeyVerifiedAt,
          session.userId,
        )
        .first<SessionRow>();
      if (row === null) {
        return null;
      }

      return session_record(row);
    },

    async replace_session(
      previousSessionId,
      userId,
      replacement,
      revokedAt,
    ) {
      const [, result] = await database.batch<SessionRow>([
        database.prepare(
          `UPDATE sessions
           SET revoked_at = ?
           WHERE id = ?
             AND user_id = ?
             AND revoked_at IS NULL
             AND expires_at > ?`,
        ).bind(revokedAt, previousSessionId, userId, revokedAt),
        database.prepare(
          `INSERT INTO sessions
            (id, user_id, token_hash, created_at, expires_at,
             email_verified_at, passkey_verified_at)
           SELECT ?, ?, ?, ?, ?, ?, ?
           FROM sessions AS previous
           JOIN users ON users.id = previous.user_id
           WHERE previous.id = ?
             AND previous.user_id = ?
             AND previous.revoked_at = ?
             AND users.status = 'active'
             AND changes() = 1
           RETURNING
             id AS session_id,
             user_id AS session_user_id,
             created_at AS session_created_at,
             expires_at AS session_expires_at,
             email_verified_at,
             passkey_verified_at,
             revoked_at`,
        ).bind(
          replacement.id,
          replacement.userId,
          replacement.tokenHash,
          replacement.createdAt,
          replacement.expiresAt,
          replacement.emailVerifiedAt,
          replacement.passkeyVerifiedAt,
          previousSessionId,
          replacement.userId,
          revokedAt,
        ),
      ]);
      if (result === undefined) {
        return null;
      }

      const [inserted] = result.results;
      if (inserted === undefined) {
        return null;
      }

      return session_record(inserted);
    },

    async find_session(tokenHash, timestamp) {
      const row = await database.prepare(
        `${session_user_select()}
         WHERE sessions.token_hash = ?
           AND sessions.revoked_at IS NULL
           AND sessions.expires_at > ?
           AND users.status = 'active'`,
      ).bind(tokenHash, timestamp).first<SessionUserRow>();
      if (row === null) {
        return null;
      }

      return session_with_user(row);
    },

    async find_session_by_id(sessionId, userId, timestamp) {
      const row = await database.prepare(
        `${session_user_select()}
         WHERE sessions.id = ?
           AND sessions.user_id = ?
           AND sessions.revoked_at IS NULL
           AND sessions.expires_at > ?
           AND users.status = 'active'`,
      ).bind(sessionId, userId, timestamp).first<SessionUserRow>();
      if (row === null) {
        return null;
      }

      return session_with_user(row);
    },

    async revoke_session(sessionId, userId, revokedAt) {
      await database.prepare(
        `UPDATE sessions
         SET revoked_at = ?
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
      ).bind(revokedAt, sessionId, userId).run();
    },

    async revoke_user_sessions(userId, revokedAt) {
      await database.prepare(
        `UPDATE sessions
         SET revoked_at = ?
         WHERE user_id = ? AND revoked_at IS NULL`,
      ).bind(revokedAt, userId).run();
    },

    async delete_user(userId, event, occurredAt) {
      const [, result] = await database.batch([
        database.prepare(
          `INSERT INTO user_event_outbox
            (id, type, user_id, occurred_at)
           SELECT ?, 'user.deleted', id, ?
           FROM users
           WHERE id = ?`,
        ).bind(event.eventId, occurredAt, userId),
        database.prepare(
          "DELETE FROM users WHERE id = ?",
        ).bind(userId),
      ]);
      if (result === undefined) {
        return false;
      }

      return result.meta.changes === 1;
    },

    async set_user_status(userId, status, timestamp) {
      const statements = [
        database.prepare(
          `UPDATE users
           SET status = ?, updated_at = ?
           WHERE id = ?`,
        ).bind(status, timestamp, userId),
      ];

      if (status === "disabled") {
        statements.push(
          database.prepare(
            `UPDATE sessions
             SET revoked_at = ?
             WHERE user_id = ? AND revoked_at IS NULL`,
          ).bind(timestamp, userId),
        );
      }

      const [result] = await database.batch(statements);
      if (result === undefined) {
        return false;
      }

      return result.meta.changes === 1;
    },

    async list_pending_user_events() {
      const result = await database.prepare(
        `SELECT id, user_id, occurred_at, attempts
         FROM user_event_outbox
         WHERE delivered_at IS NULL
         ORDER BY occurred_at
         LIMIT 100`,
      ).all<EventRow>();
      return result.results.map((row) => ({
        attempts: row.attempts,
        event: {
          version: 1,
          eventId: row.id,
          type: "user.deleted",
          userId: row.user_id,
          occurredAt: new Date(row.occurred_at).toISOString(),
        },
      }));
    },

    async record_event_attempt(eventId) {
      await database.prepare(
        `UPDATE user_event_outbox
         SET attempts = attempts + 1
         WHERE id = ? AND delivered_at IS NULL`,
      ).bind(eventId).run();
    },

    async mark_event_delivered(eventId, deliveredAt) {
      await database.prepare(
        `UPDATE user_event_outbox
         SET delivered_at = ?
         WHERE id = ? AND delivered_at IS NULL`,
      ).bind(deliveredAt, eventId).run();
    },

    async purge_expired(timestamp) {
      const deliveredRetention = timestamp - 7 * 24 * 60 * 60 * 1_000;
      await database.batch([
        database.prepare(
          "DELETE FROM sessions WHERE expires_at <= ?",
        ).bind(timestamp),
        database.prepare(
          `DELETE FROM user_event_outbox
           WHERE delivered_at IS NOT NULL AND delivered_at <= ?`,
        ).bind(deliveredRetention),
      ]);
    },
  };
}

export function create_identity_event_runtime(
  queue: Queue<UserDeletedEvent>,
): IdentityEventRuntime {
  return {
    async publish_user_event(event) {
      try {
        await queue.send(event);
        return true;
      } catch (error) {
        console.error(JSON.stringify({
          message: "user deletion event delivery failed",
          eventId: event.eventId,
          error: error_message(error),
        }));
        return false;
      }
    },
  };
}

export function create_identity_runtime(
  database: D1Database,
  queue: Queue<UserDeletedEvent>,
): IdentityRuntime {
  return {
    ...create_identity_repository_runtime(database),
    ...create_identity_event_runtime(queue),
  };
}

function session_user_select(): string {
  return `SELECT
    sessions.id AS session_id,
    sessions.user_id AS session_user_id,
    sessions.created_at AS session_created_at,
    sessions.expires_at AS session_expires_at,
    sessions.email_verified_at,
    sessions.passkey_verified_at,
    sessions.revoked_at,
    users.id,
    users.email,
    users.status,
    users.created_at,
    users.updated_at
  FROM sessions
  JOIN users ON users.id = sessions.user_id`;
}

function user_record(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function session_record(row: SessionRow): SessionRecord {
  return {
    id: row.session_id,
    userId: row.session_user_id,
    createdAt: row.session_created_at,
    expiresAt: row.session_expires_at,
    emailVerifiedAt: row.email_verified_at,
    passkeyVerifiedAt: row.passkey_verified_at,
    revokedAt: row.revoked_at,
  };
}

function session_with_user(row: SessionUserRow): SessionWithUser {
  return {
    session: session_record(row),
    user: user_record(row),
  };
}
