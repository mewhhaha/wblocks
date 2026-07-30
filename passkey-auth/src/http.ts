import {
  dynamic_route,
  match_route,
  static_route,
  type RouteDefinition,
  type RouteFailure,
  type RouteRequest,
} from "@blocks/typeclasses/routing";
import {
  FieldValidation,
  type FieldIssue,
} from "@blocks/typeclasses/validation";
import {
  error_message,
  is_record,
  json_response,
  no_content,
  origin_matches,
  read_bounded_json,
} from "@blocks/typeclasses/http";
import { from_nullable, type MaybeValue } from "@mewhhaha/typeclasses/maybe";
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import {
  type ValidationValue,
} from "@mewhhaha/typeclasses/validation";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

const MAX_JSON_BYTES = 32 * 1_024;

export function read_json(request: Request) {
  return read_bounded_json(request, MAX_JSON_BYTES);
}

export function error_response(
  code: string,
  message: string,
  status: number,
): Response {
  return json_response({ error: { code, message } }, status);
}

export function validation_response(
  issues: readonly FieldIssue[],
): Response {
  return json_response(
    {
      error: {
        code: "invalid_request",
        message: "request body is invalid",
        fields: issues,
      },
    },
    400,
  );
}

export function require_same_origin(
  request: Request,
  expectedOrigin: string,
): Response | undefined {
  if (origin_matches(request, expectedOrigin)) {
    return undefined;
  }

  return error_response("forbidden", "request origin is not allowed", 403);
}

export type PasskeyRoute =
  | readonly ["delete", string]
  | readonly ["list"]
  | readonly ["login_options"]
  | readonly ["login_verify"]
  | readonly ["registration_options"]
  | readonly ["registration_verify"]
  | readonly ["rename", string]
  | readonly ["step_up_options"]
  | readonly ["step_up_verify"];

export type PasskeyRouteFailure = RouteFailure;

const passkey_routes: readonly RouteDefinition<PasskeyRoute>[] = [
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/registration/options",
    ["registration_options"],
  ),
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/registration/verify",
    ["registration_verify"],
  ),
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/login/options",
    ["login_options"],
  ),
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/login/verify",
    ["login_verify"],
  ),
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/step-up/options",
    ["step_up_options"],
  ),
  static_route<PasskeyRoute>(
    "POST",
    "/api/auth/passkeys/step-up/verify",
    ["step_up_verify"],
  ),
  static_route<PasskeyRoute>("GET", "/api/auth/passkeys", ["list"]),
  dynamic_route<PasskeyRoute>(
    "PATCH",
    (path) => passkey_path_route("rename", path),
  ),
  dynamic_route<PasskeyRoute>(
    "DELETE",
    (path) => passkey_path_route("delete", path),
  ),
];

export function passkey_route(
  request: RouteRequest,
): ReturnType<typeof match_route<PasskeyRoute>> {
  return match_route(passkey_routes, request);
}

export { error_message, is_record, json_response, no_content };

function passkey_path_route(
  action: "delete" | "rename",
  path: string,
): MaybeValue<PasskeyRoute> {
  const passkey_id = passkey_id_from_path(path);

  if (passkey_id === null) {
    return from_nullable<PasskeyRoute>(null);
  }

  return from_nullable<PasskeyRoute>([action, passkey_id]);
}

function passkey_id_from_path(path: string): string | null {
  const prefix = "/api/auth/passkeys/";

  if (!path.startsWith(prefix)) {
    return null;
  }

  const encoded = path.slice(prefix.length);

  if (encoded.length === 0 || encoded.includes("/")) {
    return null;
  }

  const id = decode_passkey_id(encoded);

  if (id !== null && /^[A-Za-z0-9_-]{1,1024}$/u.test(id)) {
    return id;
  }

  return null;
}

function decode_passkey_id(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

export type RegistrationVerificationRequest = {
  readonly ceremonyId: string;
  readonly name: string;
  readonly response: RegistrationResponseJSON;
};

export type AuthenticationVerificationRequest = {
  readonly ceremonyId: string;
  readonly response: AuthenticationResponseJSON;
};

export function parse_registration_verification(
  value: unknown,
): ValidationValue<
  readonly FieldIssue[],
  RegistrationVerificationRequest
> {
  const fields = request_fields(value);

  return Applicative.lift(
    (ceremonyId, name, response) => ({ ceremonyId, name, response }),
    parse_ceremony_id(fields.ceremonyId),
    parse_passkey_name(fields.name),
    parse_registration_response(fields.response),
  );
}

export function parse_authentication_verification(
  value: unknown,
): ValidationValue<
  readonly FieldIssue[],
  AuthenticationVerificationRequest
> {
  const fields = request_fields(value);

  return Applicative.lift(
    (ceremonyId, response) => ({ ceremonyId, response }),
    parse_ceremony_id(fields.ceremonyId),
    parse_authentication_response(fields.response),
  );
}

export function parse_rename_request(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  return parse_passkey_name(request_fields(value).name);
}

function request_fields(
  value: unknown,
): Readonly<Record<string, unknown>> {
  if (is_record(value)) {
    return value;
  }

  return {};
}

function parse_ceremony_id(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string" || value.length === 0) {
    return FieldValidation.Invalid([
      { field: "ceremonyId", message: "ceremonyId must be a non-empty string" },
    ]);
  }

  return FieldValidation.Valid(value);
}

function parse_passkey_name(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([
      { field: "name", message: "name must be a string" },
    ]);
  }

  const name = value.trim();

  if (name.length === 0 || name.length > 64) {
    return FieldValidation.Invalid([
      { field: "name", message: "name must contain 1 to 64 characters" },
    ]);
  }

  return FieldValidation.Valid(name);
}

function parse_registration_response(
  value: unknown,
): ValidationValue<readonly FieldIssue[], RegistrationResponseJSON> {
  if (!is_registration_response(value)) {
    return FieldValidation.Invalid([
      { field: "response", message: "response is not a registration credential" },
    ]);
  }

  return FieldValidation.Valid(value);
}

function parse_authentication_response(
  value: unknown,
): ValidationValue<readonly FieldIssue[], AuthenticationResponseJSON> {
  if (!is_authentication_response(value)) {
    return FieldValidation.Invalid([
      { field: "response", message: "response is not an authentication credential" },
    ]);
  }

  return FieldValidation.Valid(value);
}

function is_registration_response(
  value: unknown,
): value is RegistrationResponseJSON {
  if (!credential_response(value) || !is_record(value.response)) {
    return false;
  }

  const transports = value.response.transports;

  if (
    transports !== undefined &&
    (
      !Array.isArray(transports) ||
      !transports.every((entry) => typeof entry === "string")
    )
  ) {
    return false;
  }

  return typeof value.response.clientDataJSON === "string" &&
    typeof value.response.attestationObject === "string";
}

function is_authentication_response(
  value: unknown,
): value is AuthenticationResponseJSON {
  if (!credential_response(value) || !is_record(value.response)) {
    return false;
  }

  const userHandle = value.response.userHandle;

  if (userHandle !== undefined && typeof userHandle !== "string") {
    return false;
  }

  return typeof value.response.clientDataJSON === "string" &&
    typeof value.response.authenticatorData === "string" &&
    typeof value.response.signature === "string";
}

function credential_response(
  value: unknown,
): value is Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly rawId: string;
  readonly type: "public-key";
} {
  return is_record(value) &&
    typeof value.id === "string" &&
    typeof value.rawId === "string" &&
    value.type === "public-key";
}
