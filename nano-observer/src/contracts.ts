import type { NanoNetwork } from "nano-protocol";

export type ObserverHealth = {
  readonly status: "healthy" | "degraded";
  readonly expectedNetwork: NanoNetwork;
  readonly nodeNetwork: NanoNetwork | null;
  readonly connected: boolean;
  readonly watchedAccounts: number;
  readonly lastCycleAt: string | null;
  readonly lastConfirmationAt: string | null;
  readonly lastError: string | null;
};
