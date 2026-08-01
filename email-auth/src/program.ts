import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import { fail, type Fails } from "@mewhhaha/typeclasses/except";
import type { SystemCapability } from "typeclasses/system";
import { Just } from "@mewhhaha/typeclasses/maybe";
import {
  complete_email_authentication,
  check_authoritative_email_limit,
  check_email_edge_limits,
  consume_magic_link,
  consume_other_magic_links,
  delete_magic_link,
  hash_secret,
  type EmailCapability,
  now,
  purge_expired,
  random_id,
  random_token,
  send_magic_link,
  store_magic_link,
} from "./capabilities.ts";
import {
  emailAudit,
  email_audit_output,
  emailPolicy,
} from "./effects.ts";

export type EmailFailure =
  | readonly ["email_unavailable"]
  | readonly ["invalid_code"]
  | readonly ["rate_limited"]
  | readonly ["user_unavailable"];

export type EmailRequirements =
  | Fails<EmailFailure>
  | EmailCapability
  | SystemCapability
  | Uses<typeof emailAudit>
  | Uses<typeof emailPolicy>;

const EmailProgram = Program.scope<EmailRequirements>();

export function request_email_link_program(email: string) {
  return EmailProgram(function* () {
    const policy = yield* emailPolicy.ask();
    const timestamp = yield* now();
    const emailHash = yield* hash_secret(email);
    const edge_limits = yield* check_email_edge_limits(emailHash);

    if (!edge_limits.emailAllowed || !edge_limits.globalAllowed) {
      return yield* fail<EmailFailure>(["rate_limited"]);
    }

    const authoritative_allowed = yield* check_authoritative_email_limit(
      emailHash,
      timestamp,
      policy.addressLimitPerMinute,
      policy.globalLimitPerMinute,
    );

    if (!authoritative_allowed) {
      return yield* fail<EmailFailure>(["rate_limited"]);
    }

    const id = yield* random_id();
    const code = yield* random_token();
    const codeHash = yield* hash_secret(code);

    yield* store_magic_link({
      id,
      email,
      codeHash,
      createdAt: timestamp,
      expiresAt: timestamp + policy.magicLinkTtlMs,
    });

    const callback = new URL(policy.emailCallbackUrl);
    callback.hash = `code=${encodeURIComponent(code)}`;
    const [delivery] = yield* send_magic_link(
      email,
      callback.toString(),
      policy.magicLinkTtlMs,
    );

    if (delivery === "failed") {
      yield* delete_magic_link(id);
      return yield* fail<EmailFailure>(["email_unavailable"]);
    }

    yield* emailAudit.tell(email_audit_output({
      type: "email.link_sent",
      linkId: id,
    }));
  });
}

export function verify_email_code_program(code: string) {
  return EmailProgram(function* () {
    const timestamp = yield* now();
    const codeHash = yield* hash_secret(code);
    const optional_magic_link = yield* consume_magic_link(codeHash, timestamp);
    const magic_link = optional_magic_link.value();

    if (!Just.is(magic_link)) {
      return yield* fail<EmailFailure>(["invalid_code"]);
    }

    const [, consumed_link] = magic_link;
    yield* consume_other_magic_links(
      consumed_link.email,
      consumed_link.id,
      timestamp,
    );

    const issued = yield* complete_email_authentication(consumed_link.email);

    if (issued.status !== "issued") {
      return yield* fail<EmailFailure>(["user_unavailable"]);
    }

    yield* emailAudit.tell(email_audit_output({
      type: "email.authentication_completed",
      userId: issued.session.principal.user.id,
    }));
    return issued.session;
  });
}

export function scheduled_maintenance_program() {
  return EmailProgram(function* () {
    const timestamp = yield* now();
    yield* purge_expired(timestamp);
  });
}
