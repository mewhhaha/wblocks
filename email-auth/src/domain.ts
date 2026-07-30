export const MAGIC_LINK_TTL_MS = 10 * 60 * 1_000;

export type EmailAuthConfig = {
  readonly publicOrigin: string;
  readonly emailCallbackUrl: string;
};

export type MagicLinkRecord = {
  readonly id: string;
  readonly email: string;
};

export type StoredMagicLink = {
  readonly id: string;
  readonly email: string;
  readonly codeHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
};
