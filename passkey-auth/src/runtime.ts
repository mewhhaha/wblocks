import {
  generateAuthenticationOptions as generate_authentication_options,
  generateRegistrationOptions as generate_registration_options,
  verifyAuthenticationResponse as verify_authentication_response,
  verifyRegistrationResponse as verify_registration_response,
} from "@simplewebauthn/server";
import type { PasskeyRuntime } from "./capabilities.ts";
import type {
  Ceremony,
  NewPasskey,
  PasskeyRecord,
} from "./domain.ts";

type PasskeyRow = {
  id: string;
  user_id: string;
  name: string;
  public_key: ArrayBuffer;
  counter: number;
  transports: string;
  device_type: PasskeyRecord["deviceType"];
  backed_up: number;
  created_at: number;
  last_used_at: number | null;
};

type CeremonyRow = {
  id: string;
  type: Ceremony["type"];
  challenge: string;
  user_id: string | null;
  session_id: string | null;
  created_at: number;
  expires_at: number;
};

export function create_passkey_runtime(
  env: PasskeyEnv,
  expected_origin: string = env.EXPECTED_ORIGIN,
): PasskeyRuntime {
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

    async authenticate_session(cookieHeader) {
      return await env.IDENTITY_VERIFIER.authenticate_session(cookieHeader);
    },

    async authenticate_recent_email(cookieHeader) {
      return await env.IDENTITY_VERIFIER.authenticate_recent_email(
        cookieHeader,
      );
    },

    async limit_login_options_edge(clientKey) {
      const edge_outcome = await env.PASSKEY_LOGIN_RATE_LIMIT.limit({
        key: clientKey,
      });
      return edge_outcome.success;
    },

    async limit_login_options_authoritative(timestamp, globalLimit) {
      const minute = Math.floor(timestamp / 60_000);
      const limiter = env.PASSKEY_RATE_LIMITER.getByName(String(minute));
      return await limiter.check_global_limit(globalLimit);
    },

    async complete_passkey_authentication(userId) {
      return await env.IDENTITY_PASSKEY_ISSUER
        .complete_passkey_authentication(userId);
    },

    async complete_passkey_step_up(input) {
      return await env.IDENTITY_PASSKEY_ISSUER.complete_passkey_step_up(input);
    },

    async get_or_create_user_handle(userId, proposedHandle, timestamp) {
      await env.PASSKEY_DB.prepare(
        `INSERT INTO user_handles (user_id, webauthn_user_id, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO NOTHING`,
      ).bind(userId, proposedHandle, timestamp).run();
      const row = await env.PASSKEY_DB.prepare(
        `SELECT webauthn_user_id
         FROM user_handles
         WHERE user_id = ?`,
      ).bind(userId).first<{ webauthn_user_id: ArrayBuffer }>();

      if (row === null) {
        throw new Error(`WebAuthn user handle for user ${userId} was not found`);
      }

      return new Uint8Array(row.webauthn_user_id);
    },

    async list_passkeys(userId) {
      const result = await env.PASSKEY_DB.prepare(
        `${passkey_select()}
         WHERE user_id = ?
         ORDER BY created_at`,
      ).bind(userId).all<PasskeyRow>();
      return result.results.map(passkey_record);
    },

    async find_passkey(id) {
      const row = await env.PASSKEY_DB.prepare(
        `${passkey_select()}
         WHERE id = ?`,
      ).bind(id).first<PasskeyRow>();
      if (row === null) {
        return null;
      }

      return passkey_record(row);
    },

    async store_passkey(input) {
      let backedUp = 0;

      if (input.passkey.backedUp) {
        backedUp = 1;
      }

      const result = await env.PASSKEY_DB.prepare(
        `INSERT INTO passkeys
          (id, user_id, name, public_key, counter, transports, device_type,
           backed_up, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      )
        .bind(
          input.passkey.id,
          input.userId,
          input.name,
          input.passkey.publicKey,
          input.passkey.counter,
          JSON.stringify(input.passkey.transports),
          input.passkey.deviceType,
          backedUp,
          input.now,
        )
        .run();
      return result.meta.changes === 1;
    },

    async update_passkey_usage(input) {
      let backedUp = 0;

      if (input.backedUp) {
        backedUp = 1;
      }

      const result = await env.PASSKEY_DB.prepare(
        `UPDATE passkeys
         SET counter = ?,
             device_type = ?,
             backed_up = ?,
             last_used_at = ?
         WHERE id = ? AND counter = ?`,
      )
        .bind(
          input.counter,
          input.deviceType,
          backedUp,
          input.now,
          input.id,
          input.previousCounter,
        )
        .run();
      return result.meta.changes === 1;
    },

    async rename_passkey(id, userId, name) {
      const result = await env.PASSKEY_DB.prepare(
        `UPDATE passkeys
         SET name = ?
         WHERE id = ? AND user_id = ?`,
      ).bind(name, id, userId).run();
      return result.meta.changes === 1;
    },

    async delete_passkey(id, userId) {
      const result = await env.PASSKEY_DB.prepare(
        "DELETE FROM passkeys WHERE id = ? AND user_id = ?",
      ).bind(id, userId).run();
      return result.meta.changes === 1;
    },

    async store_ceremony(ceremony) {
      await env.PASSKEY_DB.prepare(
        `INSERT INTO ceremonies
          (id, type, challenge, user_id, session_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          ceremony.id,
          ceremony.type,
          ceremony.challenge,
          ceremony.userId,
          ceremony.sessionId,
          ceremony.createdAt,
          ceremony.expiresAt,
        )
        .run();
    },

    async consume_ceremony(input) {
      const row = await env.PASSKEY_DB.prepare(
        `UPDATE ceremonies
         SET consumed_at = ?
         WHERE id = ?
           AND type = ?
           AND user_id IS ?
           AND session_id IS ?
           AND consumed_at IS NULL
           AND expires_at > ?
         RETURNING
           id, type, challenge, user_id, session_id, created_at, expires_at`,
      )
        .bind(
          input.now,
          input.id,
          input.type,
          input.userId,
          input.sessionId,
          input.now,
        )
        .first<CeremonyRow>();
      if (row === null) {
        return null;
      }

      return {
        id: row.id,
        type: row.type,
        challenge: row.challenge,
        userId: row.user_id,
        sessionId: row.session_id,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      };
    },

    generate_registration_options(input) {
      return generate_registration_options({
        rpName: env.RP_NAME,
        rpID: env.RP_ID,
        userName: input.principal.user.email,
        userDisplayName: input.principal.user.email,
        userID: input.userHandle,
        timeout: 60_000,
        attestationType: "none",
        excludeCredentials: input.passkeys.map((passkey) => ({
          id: passkey.id,
          transports: [...passkey.transports],
        })),
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      });
    },

    async verify_registration(input): Promise<NewPasskey | null> {
      try {
        const verification = await verify_registration_response({
          response: input.response,
          expectedChallenge: input.challenge,
          expectedOrigin: expected_origin,
          expectedRPID: env.RP_ID,
          requireUserVerification: true,
        });

        if (!verification.verified) {
          return null;
        }

        const registration = verification.registrationInfo;
        let transports = registration.credential.transports;

        if (transports === undefined) {
          transports = [];
        }

        return {
          id: registration.credential.id,
          publicKey: registration.credential.publicKey,
          counter: registration.credential.counter,
          transports,
          deviceType: registration.credentialDeviceType,
          backedUp: registration.credentialBackedUp,
        };
      } catch (error) {
        console.warn(JSON.stringify({
          message: "passkey registration verification rejected",
          error: error_name(error),
        }));
        return null;
      }
    },

    generate_authentication_options(passkeys) {
      let allowCredentials: Parameters<
        typeof generate_authentication_options
      >[0]["allowCredentials"];

      if (passkeys !== null) {
        allowCredentials = passkeys.map((passkey) => ({
          id: passkey.id,
          transports: [...passkey.transports],
        }));
      }

      return generate_authentication_options({
        rpID: env.RP_ID,
        timeout: 60_000,
        userVerification: "required",
        allowCredentials,
      });
    },

    async verify_authentication(input) {
      try {
        const verification = await verify_authentication_response({
          response: input.response,
          expectedChallenge: input.challenge,
          expectedOrigin: expected_origin,
          expectedRPID: env.RP_ID,
          requireUserVerification: true,
          credential: {
            id: input.passkey.id,
            publicKey: input.passkey.publicKey,
            counter: input.passkey.counter,
            transports: [...input.passkey.transports],
          },
        });

        if (!verification.verified) {
          return null;
        }

        return {
          counter: verification.authenticationInfo.newCounter,
          deviceType: verification.authenticationInfo.credentialDeviceType,
          backedUp: verification.authenticationInfo.credentialBackedUp,
        };
      } catch (error) {
        console.warn(JSON.stringify({
          message: "passkey authentication verification rejected",
          error: error_name(error),
        }));
        return null;
      }
    },

    async delete_user_passkeys(userId) {
      await env.PASSKEY_DB.prepare(
        "DELETE FROM user_handles WHERE user_id = ?",
      ).bind(userId).run();
    },

    async purge_expired(timestamp) {
      await env.PASSKEY_DB.prepare(
        "DELETE FROM ceremonies WHERE expires_at <= ?",
      ).bind(timestamp).run();
    },
  };
}

function passkey_select(): string {
  return `SELECT
    id,
    user_id,
    name,
    public_key,
    counter,
    transports,
    device_type,
    backed_up,
    created_at,
    last_used_at
  FROM passkeys`;
}

function passkey_record(row: PasskeyRow): PasskeyRecord {
  const transports: unknown = JSON.parse(row.transports);

  if (
    !Array.isArray(transports) ||
    !transports.every(is_authenticator_transport)
  ) {
    throw new Error(`passkey ${row.id} has invalid transports`);
  }

  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    publicKey: new Uint8Array(row.public_key),
    counter: row.counter,
    transports,
    deviceType: row.device_type,
    backedUp: row.backed_up === 1,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

function error_name(error: unknown): string {
  if (error instanceof Error) {
    return error.name;
  }

  return typeof error;
}

function is_authenticator_transport(
  value: unknown,
): value is PasskeyRecord["transports"][number] {
  return value === "ble" ||
    value === "cable" ||
    value === "hybrid" ||
    value === "internal" ||
    value === "nfc" ||
    value === "smart-card" ||
    value === "usb";
}
