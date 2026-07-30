import {
  Left,
  Right,
  type EitherValue,
} from "@mewhhaha/typeclasses/either";
import {
  Effect,
  has_tag,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import {
  Just,
  Nothing,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";
import {
  reader,
} from "@mewhhaha/typeclasses/reader";

export type RouteRequest = {
  readonly method: string;
  readonly path: string;
};

export type RouteFailure =
  | readonly ["method_not_allowed", string]
  | readonly ["not_found", string];

export type RouteMatcher<route> = (
  request: RouteRequest,
) => EitherValue<RouteFailure, route>;

export type RouteDefinition<route> = {
  readonly method: string;
  match_path(path: string): MaybeValue<route>;
};

export const route_request_reader = reader<
  "route-request",
  RouteRequest
>();

function route_operation<route>() {
  return Effect.operation<EitherValue<RouteFailure, route>>()(
    ["routing.select_route"],
  );
}

export type Router<route> = ReturnType<typeof route_operation<route>>;

type WithoutRouter<requirements> = requirements extends Router<unknown>
  ? never
  : requirements;

export function select_route<route>(): Effect<
  Router<route>,
  EitherValue<RouteFailure, route>
> {
  return Effect.send(route_operation<route>());
}

export function run_router<requirements, item, route>(
  effect: Effect<requirements, item>,
  matcher: RouteMatcher<route>,
): Effect<
  WithoutRouter<requirements> | Uses<typeof route_request_reader>,
  item
> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  if (has_tag(effect[1], "routing.select_route")) {
    return Effect.bind(
      Effect.lift(route_request_reader.ask()),
      (request) => run_router(effect[2](matcher(request)), matcher),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutRouter<requirements>,
    (value) => run_router(effect[2](value), matcher),
  );
}

export function static_route<route>(
  method: string,
  path: string,
  route: route,
): RouteDefinition<route> {
  return {
    method,
    match_path(candidate_path) {
      if (candidate_path === path) {
        return Just(route);
      }

      return Nothing<route>();
    },
  };
}

export function dynamic_route<route>(
  method: string,
  match_path: (path: string) => MaybeValue<route>,
): RouteDefinition<route> {
  return { method, match_path };
}

export function match_route<route>(
  definitions: readonly RouteDefinition<route>[],
  request: RouteRequest,
): EitherValue<RouteFailure, route> {
  let path_matched = false;

  for (const definition of definitions) {
    const matched = definition.match_path(request.path).value();

    if (!Just.is(matched)) {
      continue;
    }

    path_matched = true;

    if (definition.method !== request.method) {
      continue;
    }

    return Right<RouteFailure, route>(matched[1]);
  }

  if (path_matched) {
    return Left<RouteFailure, route>(
      ["method_not_allowed", request.method],
    );
  }

  return Left<RouteFailure, route>(["not_found", request.path]);
}
