export type ObserverHealth = {
  readonly status: "healthy" | "degraded";
  readonly expectedNetwork: string;
  readonly nodeNetwork: string | null;
  readonly connected: boolean;
  readonly watchedAccounts: number;
  readonly lastCycleAt: string | null;
  readonly lastConfirmationAt: string | null;
  readonly lastError: string | null;
};
