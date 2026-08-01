import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { reader } from "@mewhhaha/typeclasses/reader";
import { writer_cell } from "@mewhhaha/typeclasses/writer";
import { CEREMONY_TTL_MS, type CeremonyType } from "./domain.ts";

export type PasskeyPolicy = {
  readonly ceremonyTtlMs: number;
  readonly globalLoginLimitPerMinute: number;
};

export const passkeyPolicy = reader<"passkey-policy", PasskeyPolicy>();

export const defaultPasskeyPolicy: PasskeyPolicy = {
  ceremonyTtlMs: CEREMONY_TTL_MS,
  globalLoginLimitPerMinute: 300,
};

export type PasskeyAuditEvent =
  | {
    readonly type: "passkey.ceremony_started";
    readonly ceremonyId: string;
    readonly ceremonyType: CeremonyType;
  }
  | {
    readonly type: "passkey.authentication_completed";
    readonly userId: string;
  }
  | {
    readonly type: "passkey.registered";
    readonly userId: string;
  }
  | {
    readonly type: "passkey.renamed";
    readonly passkeyId: string;
    readonly userId: string;
  }
  | {
    readonly type: "passkey.deleted";
    readonly passkeyId: string;
    readonly userId: string;
  };

export const passkeyAudit = writer_cell<
  "passkey-audit",
  AsArray,
  PasskeyAuditEvent
>();

export function passkey_audit_output(event: PasskeyAuditEvent) {
  return ArrayT([event]);
}
