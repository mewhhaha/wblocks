import {
  match_route,
  static_route,
  type RouteDefinition,
  type RouteFailure,
  type RouteRequest,
} from "@blocks/typeclasses/routing";
import {
  error_message,
  json_response,
  no_content,
  origin_matches,
} from "@blocks/typeclasses/http";
import type {
  IdentityApiError,
  IdentityApiErrorCode,
} from "./contracts.ts";

export function error_response(
  code: IdentityApiErrorCode,
  message: string,
  status: number,
): Response {
  const body: IdentityApiError = {
    error: { code, message },
  };
  return json_response(body, status);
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

export type IdentityRoute =
  | "current_session"
  | "delete_current_user"
  | "logout"
  | "logout_all";

export type IdentityRouteFailure = RouteFailure;

const identity_routes: readonly RouteDefinition<IdentityRoute>[] = [
  static_route<IdentityRoute>(
    "GET",
    "/api/auth/session",
    "current_session",
  ),
  static_route<IdentityRoute>("POST", "/api/auth/logout", "logout"),
  static_route<IdentityRoute>(
    "POST",
    "/api/auth/logout-all",
    "logout_all",
  ),
  static_route<IdentityRoute>(
    "DELETE",
    "/api/auth/user",
    "delete_current_user",
  ),
];

export function identity_route(
  request: RouteRequest,
): ReturnType<typeof match_route<IdentityRoute>> {
  return match_route(identity_routes, request);
}

export { error_message, json_response, no_content };
