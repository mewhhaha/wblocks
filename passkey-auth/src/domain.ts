import type {
  AuthenticatorTransportFuture,
} from "@simplewebauthn/server";

export const CEREMONY_TTL_MS = 5 * 60 * 1_000;

export type CeremonyType = "registration" | "login" | "step_up";

export type Ceremony = {
  readonly id: string;
  readonly type: CeremonyType;
  readonly challenge: string;
  readonly userId: string | null;
  readonly sessionId: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
};

export type PasskeyRecord = {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly publicKey: Uint8Array<ArrayBuffer>;
  readonly counter: number;
  readonly transports: readonly AuthenticatorTransportFuture[];
  readonly deviceType: "singleDevice" | "multiDevice";
  readonly backedUp: boolean;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
};

export type Passkey = {
  readonly id: string;
  readonly name: string;
  readonly transports: readonly AuthenticatorTransportFuture[];
  readonly deviceType: "singleDevice" | "multiDevice";
  readonly backedUp: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
};

export type NewPasskey = Omit<
  PasskeyRecord,
  "userId" | "name" | "createdAt" | "lastUsedAt"
>;
