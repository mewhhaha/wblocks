import {
  resolve_allowed_origin,
  type OriginPolicy,
} from "typeclasses/http";
import { Just } from "@mewhhaha/typeclasses/maybe";

export const MAGIC_LINK_TTL_MS = 10 * 60 * 1_000;

export type EmailAuthConfig = {
  readonly publicOrigin: OriginPolicy;
  readonly emailCallbackUrl: string;
};

export function resolve_email_request_config(
  config: EmailAuthConfig,
  request_origin: string | null,
): EmailAuthConfig {
  if (config.publicOrigin[0] === "exact") {
    return config;
  }

  const allowed_origin = resolve_allowed_origin(
    config.publicOrigin,
    request_origin,
  ).value();

  if (!Just.is(allowed_origin)) {
    return config;
  }

  const callback = new URL(config.emailCallbackUrl);
  const resolved_callback = new URL(
    `${callback.pathname}${callback.search}`,
    allowed_origin[1],
  );

  return {
    publicOrigin: config.publicOrigin,
    emailCallbackUrl: resolved_callback.toString(),
  };
}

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
