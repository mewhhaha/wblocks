import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { reader } from "@mewhhaha/typeclasses/reader";
import { writer_cell } from "@mewhhaha/typeclasses/writer";
import {
  type EmailAuthConfig,
  MAGIC_LINK_TTL_MS,
} from "./domain.ts";

export type EmailPolicy = EmailAuthConfig & {
  readonly addressLimitPerMinute: number;
  readonly globalLimitPerMinute: number;
  readonly magicLinkTtlMs: number;
};

export const emailPolicy = reader<"email-policy", EmailPolicy>();

export function default_email_policy(config: EmailAuthConfig): EmailPolicy {
  return {
    ...config,
    addressLimitPerMinute: 3,
    globalLimitPerMinute: 100,
    magicLinkTtlMs: MAGIC_LINK_TTL_MS,
  };
}

export type EmailAuditEvent =
  | {
    readonly type: "email.link_sent";
    readonly linkId: string;
  }
  | {
    readonly type: "email.authentication_completed";
    readonly userId: string;
  };

export const emailAudit = writer_cell<
  "email-audit",
  AsArray,
  EmailAuditEvent
>();

export function email_audit_output(event: EmailAuditEvent) {
  return ArrayT([event]);
}
