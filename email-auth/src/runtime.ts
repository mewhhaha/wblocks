import type { EmailRuntime } from "./capabilities.ts";
import type { MagicLinkRecord } from "./domain.ts";
import { error_message } from "./http.ts";

type MagicLinkRow = {
  id: string;
  email: string;
  created_at: number;
  expires_at: number;
  consumed_at: number | null;
};

export function create_email_runtime(env: EmailEnv): EmailRuntime {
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

    limit_email_address(emailHash) {
      return env.EMAIL_ADDRESS_RATE_LIMIT.limit({ key: emailHash })
        .then((result) => result.success);
    },

    limit_email_global() {
      return env.EMAIL_GLOBAL_RATE_LIMIT.limit({ key: "email-auth" })
        .then((result) => result.success);
    },

    async send_magic_link(email, url) {
      try {
        await env.EMAIL.send({
          from: {
            email: env.EMAIL_FROM_ADDRESS,
            name: env.EMAIL_FROM_NAME,
          },
          to: email,
          subject: "Sign in to your account",
          text: `Use this link to sign in:\n\n${url}\n\nThis link expires in 10 minutes and can only be used once.`,
          html: `<p>Use this link to sign in:</p><p><a href="${url.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}">Sign in</a></p><p>This link expires in 10 minutes and can only be used once.</p>`,
        });
        return ["sent"];
      } catch (error) {
        console.error({
          message: "authentication email delivery failed",
          error: error_message(error),
        });
        return ["failed", { message: error_message(error) }];
      }
    },

    async store_magic_link(magicLink) {
      await env.EMAIL_DB.prepare(
        `INSERT INTO magic_links
          (id, email, code_hash, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).bind(
        magicLink.id,
        magicLink.email,
        magicLink.codeHash,
        magicLink.createdAt,
        magicLink.expiresAt,
      ).run();
    },

    async delete_magic_link(id) {
      await env.EMAIL_DB.prepare(
        "DELETE FROM magic_links WHERE id = ?",
      ).bind(id).run();
    },

    async consume_magic_link(codeHash, timestamp) {
      const row = await env.EMAIL_DB.prepare(
        `UPDATE magic_links
         SET consumed_at = ?
         WHERE code_hash = ?
           AND consumed_at IS NULL
           AND expires_at > ?
         RETURNING id, email, created_at, expires_at, consumed_at`,
      ).bind(timestamp, codeHash, timestamp).first<MagicLinkRow>();
      if (row === null) {
        return null;
      }

      return magic_link_record(row);
    },

    async consume_other_magic_links(email, exceptId, timestamp) {
      await env.EMAIL_DB.prepare(
        `UPDATE magic_links
         SET consumed_at = ?
         WHERE email = ?
           AND id <> ?
           AND consumed_at IS NULL`,
      ).bind(timestamp, email, exceptId).run();
    },

    async purge_expired(timestamp) {
      await env.EMAIL_DB.prepare(
        "DELETE FROM magic_links WHERE expires_at <= ?",
      ).bind(timestamp).run();
    },

    async complete_email_authentication(email) {
      return await env.IDENTITY.complete_email_authentication(email);
    },
  };
}

function magic_link_record(row: MagicLinkRow): MagicLinkRecord {
  return {
    id: row.id,
    email: row.email,
  };
}
