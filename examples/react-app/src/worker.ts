import { WorkerEntrypoint } from "cloudflare:workers";
import {
  Left,
  Right,
  type EitherValue,
} from "@mewhhaha/typeclasses/either";
import {
  Effect,
  has_tag,
  Program,
  type Operation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { type AsTask, from_fn, run_task } from "@mewhhaha/typeclasses/task";
import {
  route_request_reader,
  run_router,
  select_route,
  type RouteFailure,
  type RouteRequest,
  type Router,
} from "typeclasses/routing";

type GatewayRoute = "assets" | "email" | "identity" | "passkey";

type ForwardRequest =
  & Operation<Response>
  & readonly [
    "example.gateway.forward",
    { readonly route: GatewayRoute; readonly request: Request },
  ];

type GatewayRequirements = ForwardRequest | Router<GatewayRoute>;

type GatewayRuntime = {
  forward(route: GatewayRoute, request: Request): Promise<Response>;
};

type WithoutForwardRequest<requirements> =
  requirements extends ForwardRequest ? never : requirements;

const GatewayProgram = Program.scope<GatewayRequirements>();

export default class ExampleGatewayWorker extends WorkerEntrypoint<ExampleEnv> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    try {
      return await run_gateway_request(
        route_request(request),
        create_gateway_runtime(this.env),
        { method: request.method, path: url.pathname },
      );
    } catch (error) {
      console.error(JSON.stringify({
        message: "example gateway request failed",
        method: request.method,
        path: url.pathname,
        error: error_message(error),
      }));
      return Response.json(
        { error: { code: "internal_error", message: "gateway failed" } },
        {
          status: 500,
          headers: { "cache-control": "no-store" },
        },
      );
    }
  }
}

function route_request(request: Request) {
  return GatewayProgram(function* () {
    const selected_route = yield* select_route<GatewayRoute>();
    const route = selected_route.value();

    if (Left.is(route)) {
      return Response.json(
        { error: { code: route[1][0], message: route[1][1] } },
        {
          status: 404,
          headers: { "cache-control": "no-store" },
        },
      );
    }

    return yield* forward_request(route[1], request);
  });
}

function forward_request(
  route: GatewayRoute,
  request: Request,
): Effect<ForwardRequest, Response> {
  return Effect.send<ForwardRequest>([
    "example.gateway.forward",
    { route, request },
  ]);
}

function gateway_route(
  request: RouteRequest,
): EitherValue<RouteFailure, GatewayRoute> {
  if (request.path.startsWith("/api/auth/email/")) {
    return Right<RouteFailure, GatewayRoute>("email");
  }

  if (request.path.startsWith("/api/auth/passkeys")) {
    return Right<RouteFailure, GatewayRoute>("passkey");
  }

  if (request.path.startsWith("/api/auth/")) {
    return Right<RouteFailure, GatewayRoute>("identity");
  }

  return Right<RouteFailure, GatewayRoute>("assets");
}

function run_gateway_requests<requirements, item>(
  effect: Effect<requirements, item>,
  runtime: GatewayRuntime,
): Effect<WithoutForwardRequest<requirements> | Uses<AsTask>, item> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  if (has_tag(effect[1], "example.gateway.forward")) {
    const input = effect[1][1];

    if (!is_forward_request(input)) {
      throw new Error("example.gateway.forward received an invalid payload");
    }

    return Effect.bind(
      Effect.lift(from_fn(() => runtime.forward(input.route, input.request))),
      (response) => run_gateway_requests(effect[2](response), runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutForwardRequest<requirements>,
    (value) => run_gateway_requests(effect[2](value), runtime),
  );
}

function run_gateway_request(
  program: ReturnType<typeof route_request>,
  runtime: GatewayRuntime,
  request: RouteRequest,
): Promise<Response> {
  return Effect.interpret(program)
    .handle((effect) => run_router(effect, gateway_route))
    .handle((effect) => run_reader(route_request_reader, effect, request))
    .handle((effect) => run_gateway_requests(effect, runtime))
    .run(run_task);
}

function create_gateway_runtime(env: ExampleEnv): GatewayRuntime {
  return {
    forward(route, request) {
      switch (route) {
        case "assets":
          return env.ASSETS.fetch(request);
        case "email":
          return env.EMAIL_AUTH_HTTP.fetch(request);
        case "identity":
          return env.IDENTITY_HTTP.fetch(request);
        case "passkey":
          return env.PASSKEY_AUTH_HTTP.fetch(request);
      }
    },
  };
}

function is_forward_request(
  value: unknown,
): value is { readonly route: GatewayRoute; readonly request: Request } {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (!("route" in value) || !("request" in value)) {
    return false;
  }

  if (!(value.request instanceof Request)) {
    return false;
  }

  return value.route === "assets" ||
    value.route === "email" ||
    value.route === "identity" ||
    value.route === "passkey";
}

function error_message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
