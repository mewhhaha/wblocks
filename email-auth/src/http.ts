import {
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
import {
  type ValidationValue,
} from "@mewhhaha/typeclasses/validation";
import {
  parse_email,
} from "@blocks/identity/email";
import type {
  EmailApiError,
  EmailApiErrorCode,
} from "./contracts.ts";

const MAX_JSON_BYTES = 16_384;

export function read_json(request: Request) {
  return read_bounded_json(request, MAX_JSON_BYTES);
}

export function error_response(
  code: EmailApiErrorCode,
  message: string,
  status: number,
): Response {
  const body: EmailApiError = { error: { code, message } };
  return json_response(body, status);
}

export function validation_response(issues: readonly FieldIssue[]): Response {
  return json_response(
    {
      error: {
        code: "invalid_email",
        message: "email is invalid",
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

export function route_not_found(path: string): Response {
  return error_response("not_found", `route not found: ${path}`, 404);
}

export function method_not_allowed(method: string): Response {
  return error_response(
    "method_not_allowed",
    `method not allowed: ${method}`,
    405,
  );
}

export type EmailRoute = "request_link" | "verify_code";

export type EmailRouteFailure = RouteFailure;

const email_routes: readonly RouteDefinition<EmailRoute>[] = [
  static_route<EmailRoute>(
    "POST",
    "/api/auth/email/request",
    "request_link",
  ),
  static_route<EmailRoute>(
    "POST",
    "/api/auth/email/verify",
    "verify_code",
  ),
];

export function email_route(
  request: RouteRequest,
): ReturnType<typeof match_route<EmailRoute>> {
  return match_route(email_routes, request);
}

export { error_message, is_record, json_response, no_content };

export function parse_email_request(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (!is_record(value)) {
    return parse_email(undefined);
  }

  return parse_email(value.email);
}

export function parse_code_request(
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (!is_record(value) || typeof value.code !== "string") {
    return FieldValidation.Invalid([
      { field: "code", message: "code must be a string" },
    ]);
  }

  if (!/^[A-Za-z0-9_-]{43}$/u.test(value.code)) {
    return FieldValidation.Invalid([
      { field: "code", message: "code must be a valid authentication code" },
    ]);
  }

  return FieldValidation.Valid(value.code);
}
