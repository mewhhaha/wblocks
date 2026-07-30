import {
  Left,
  Right,
  type EitherValue,
} from "@mewhhaha/typeclasses/either";
import { is_record } from "@blocks/typeclasses/http";
import type { Principal } from "./contracts.ts";

export type ClientDecodeFailure = readonly [
  "invalid_response",
  string,
];

export function decode_principal_response(
  value: unknown,
): EitherValue<ClientDecodeFailure, Principal> {
  if (!is_record(value)) {
    return invalid_response("response body must be an object");
  }

  return decode_principal(value.principal);
}

export function decode_principal(
  value: unknown,
): EitherValue<ClientDecodeFailure, Principal> {
  if (!is_record(value)) {
    return invalid_response("principal must be an object");
  }

  const user = value.user;
  const session = value.session;

  if (!is_record(user)) {
    return invalid_response("principal.user must be an object");
  }

  if (!is_record(session)) {
    return invalid_response("principal.session must be an object");
  }

  if (
    typeof user.id !== "string" ||
    typeof user.email !== "string" ||
    typeof user.createdAt !== "string" ||
    typeof user.updatedAt !== "string"
  ) {
    return invalid_response("principal.user contains invalid fields");
  }

  if (
    typeof session.id !== "string" ||
    typeof session.expiresAt !== "string" ||
    !is_nullable_string(session.emailVerifiedAt) ||
    !is_nullable_string(session.passkeyVerifiedAt)
  ) {
    return invalid_response("principal.session contains invalid fields");
  }

  return Right<ClientDecodeFailure, Principal>({
    user: {
      id: user.id,
      email: user.email,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    session: {
      id: session.id,
      expiresAt: session.expiresAt,
      emailVerifiedAt: session.emailVerifiedAt,
      passkeyVerifiedAt: session.passkeyVerifiedAt,
    },
  });
}

export function decoded_client_value<item>(
  value: EitherValue<ClientDecodeFailure, item>,
  service: string,
): item {
  const decoded = value.value();

  if (Left.is(decoded)) {
    throw new Error(`${service} returned an invalid response: ${decoded[1][1]}`);
  }

  return decoded[1];
}

function is_nullable_string(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function invalid_response<item>(
  message: string,
): EitherValue<ClientDecodeFailure, item> {
  return Left<ClientDecodeFailure, item>(["invalid_response", message]);
}
