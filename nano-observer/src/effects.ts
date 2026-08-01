import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { reader } from "@mewhhaha/typeclasses/reader";
import { writer_cell } from "@mewhhaha/typeclasses/writer";
import type { NanoNetwork } from "nano-protocol";

export type ObserverConfig = {
  readonly expectedNetwork: NanoNetwork;
};

export type ObserverPolicy = {
  readonly accountBatchSize: number;
  readonly maximumTransfersPerCycle: number;
};

export const observerConfig = reader<"nano-observer-config", ObserverConfig>();
export const observerPolicy = reader<"nano-observer-policy", ObserverPolicy>();

export const defaultObserverPolicy: ObserverPolicy = {
  accountBatchSize: 100,
  maximumTransfersPerCycle: 1_000,
};

export type ObserverAuditEvent =
  | { readonly type: "nano.observer_cycle"; readonly accounts: number; readonly transfers: number }
  | { readonly type: "nano.observer_confirmation"; readonly blockHash: string; readonly source: "websocket" | "reconciliation" }
  | { readonly type: "nano.observer_subscription"; readonly accounts: number };

export const observerAudit = writer_cell<
  "nano-observer-audit",
  AsArray,
  ObserverAuditEvent
>();

export function observer_audit_output(event: ObserverAuditEvent) {
  return ArrayT([event]);
}
