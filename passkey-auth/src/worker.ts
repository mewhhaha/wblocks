import { WorkerEntrypoint } from "cloudflare:workers";
import { ArrayT } from "@mewhhaha/typeclasses/array";
import {
  Left,
  type Either,
} from "@mewhhaha/typeclasses/either";
import { Just } from "@mewhhaha/typeclasses/maybe";
import {
  Effect,
  Program,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import {
  run_except,
  type WithoutFails,
} from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import {
  type AsTask,
  from_fn,
  run_task,
} from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import {
  configuration_error,
  parse_application_origin,
  parse_non_empty,
} from "typeclasses/configuration";
import {
  resolve_allowed_origin,
  type OriginPolicy,
} from "typeclasses/http";
import { run_system_capabilities } from "typeclasses/system";
import type { UserDeletedEvent } from "@blocks/identity/contracts";
import type { Principal } from "@blocks/identity/contracts";
import {
  route_request_reader,
  run_router,
  select_route,
  type RouteFailure,
  type Router,
} from "typeclasses/routing";
import {
  delete_passkey_program,
  delete_user_passkeys_program,
  list_passkeys_program,
  login_options_program,
  type PasskeyFailure,
  type PasskeyRequirements,
  registration_options_program,
  rename_passkey_program,
  scheduled_maintenance_program,
  step_up_options_program,
  verify_login_program,
  verify_registration_program,
  verify_step_up_program,
} from "./program.ts";
import {
  error_message,
  error_response,
  is_record,
  json_response,
  no_content,
  parse_authentication_verification,
  parse_registration_verification,
  parse_rename_request,
  passkey_route,
  read_json,
  require_same_origin,
  type PasskeyRoute,
  validation_response,
} from "./http.ts";
import {
  type PasskeyRuntime,
  run_passkey_identity,
  run_passkey_rate_limit,
  run_passkey_repository,
  run_passkey_webauthn,
} from "./capabilities.ts";
import { create_passkey_runtime } from "./runtime.ts";
import {
  run_passkey_program,
  type PasskeyExecution,
} from "./execution.ts";
import {
  defaultPasskeyPolicy,
  passkeyAudit,
  type PasskeyAuditEvent,
  passkeyPolicy,
  type PasskeyPolicy,
} from "./effects.ts";

export { PasskeyRateLimiter } from "./rate-limiter.ts";

type PasskeyRequestRequirements =
  | WithoutFails<PasskeyRequirements>
  | Router<PasskeyRoute>
  | Uses<AsTask>;

type PasskeyConfig = {
  readonly origin: OriginPolicy;
};

type PasskeyOptions<options> = {
  readonly ceremonyId: string;
  readonly options: options;
};

type PasskeyVerification = {
  readonly principal: Principal;
  readonly setCookie?: string;
};

const PasskeyRequestProgram = Program.scope<PasskeyRequestRequirements>();

export default class PasskeyAuthWorker extends WorkerEntrypoint<PasskeyEnv> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    try {
      const config = passkey_config(this.env);
      return await run_passkey_request(
        route_request(request, config),
        create_passkey_runtime(
          this.env,
          request_expected_origin(config.origin, request),
        ),
        defaultPasskeyPolicy,
        {
          method: request.method,
          path: url.pathname,
        },
      );
    } catch (error) {
      console.error(JSON.stringify({
        message: "passkey authentication request failed",
        method: request.method,
        path: url.pathname,
        error: error_message(error),
      }));
      return error_response(
        "internal_error",
        "passkey service failed",
        500,
      );
    }
  }

  override async queue(batch: MessageBatch<unknown>): Promise<void> {
    for (const message of batch.messages) {
      const event = parse_user_deleted_event(message.body);

      if (event === null) {
        console.error(JSON.stringify({
          message: "invalid user deletion event",
          messageId: message.id,
        }));
        message.retry();
        continue;
      }

      try {
        await execute(delete_user_passkeys_program(event.userId), this.env);
        message.ack();
      } catch (error) {
        console.error(JSON.stringify({
          message: "user passkey deletion failed",
          eventId: event.eventId,
          userId: event.userId,
          error: error_message(error),
        }));
        message.retry();
      }
    }
  }

  override async scheduled(): Promise<void> {
    await execute(scheduled_maintenance_program(), this.env);
  }
}

function route_request(
  request: Request,
  config: PasskeyConfig,
) {
  return PasskeyRequestProgram(function* () {
    if (request.method !== "GET") {
      const forbidden = require_same_origin(request, config.origin);

      if (forbidden !== undefined) {
        return forbidden;
      }
    }

    const selected_route = yield* select_route<PasskeyRoute>();
    const route = selected_route.value();

    if (Left.is(route)) {
      return route_failure_response(route[1]);
    }

    switch (route[1][0]) {
      case "registration_options":
        return yield* registration_options(request);
      case "registration_verify":
        return yield* verify_registration(request);
      case "login_options":
        return yield* login_options(request);
      case "login_verify":
        return yield* verify_login(request);
      case "step_up_options":
        return yield* step_up_options(request);
      case "step_up_verify":
        return yield* verify_step_up(request);
      case "list":
        return yield* list_passkeys(request);
      case "rename": {
        const credential_id = route[1][1];
        return yield* rename_passkey(request, credential_id);
      }
      case "delete": {
        const credential_id = route[1][1];
        return yield* delete_passkey(request, credential_id);
      }
    }
  });
}

function registration_options(request: Request) {
  return PasskeyRequestProgram(function* () {
    const outcome = (
      yield* run_except(
        registration_options_program(request.headers.get("cookie")),
      )
    ).value();
    return options_response(outcome);
  });
}

function verify_registration(request: Request) {
  return PasskeyRequestProgram(function* () {
    const body = yield* parsed_body(request);

    if (body instanceof Response) {
      return body;
    }

    const parsed = parse_registration_verification(body).value();

    if (Invalid.is(parsed)) {
      const [, issues] = parsed;
      return validation_response(issues);
    }

    const [, verification] = parsed;
    const outcome = (
      yield* run_except(verify_registration_program({
        cookieHeader: request.headers.get("cookie"),
        ceremonyId: verification.ceremonyId,
        name: verification.name,
        response: verification.response,
      }))
    ).value();
    return verification_response(outcome);
  });
}

function login_options(request: Request) {
  return PasskeyRequestProgram(function* () {
    let client_key = request.headers.get("cf-connecting-ip");

    if (client_key === null) {
      client_key = "unknown";
    }

    const outcome = (
      yield* run_except(login_options_program(client_key))
    ).value();
    return options_response(outcome);
  });
}

function verify_login(request: Request) {
  return PasskeyRequestProgram(function* () {
    const body = yield* parsed_body(request);

    if (body instanceof Response) {
      return body;
    }

    const parsed = parse_authentication_verification(body).value();

    if (Invalid.is(parsed)) {
      const [, issues] = parsed;
      return validation_response(issues);
    }

    const [, verification] = parsed;
    const outcome = (
      yield* run_except(verify_login_program({
        ceremonyId: verification.ceremonyId,
        response: verification.response,
      }))
    ).value();
    return verification_response(outcome);
  });
}

function step_up_options(request: Request) {
  return PasskeyRequestProgram(function* () {
    const outcome = (
      yield* run_except(
        step_up_options_program(request.headers.get("cookie")),
      )
    ).value();
    return options_response(outcome);
  });
}

function verify_step_up(request: Request) {
  return PasskeyRequestProgram(function* () {
    const body = yield* parsed_body(request);

    if (body instanceof Response) {
      return body;
    }

    const parsed = parse_authentication_verification(body).value();

    if (Invalid.is(parsed)) {
      const [, issues] = parsed;
      return validation_response(issues);
    }

    const [, verification] = parsed;
    const outcome = (
      yield* run_except(verify_step_up_program({
        cookieHeader: request.headers.get("cookie"),
        ceremonyId: verification.ceremonyId,
        response: verification.response,
      }))
    ).value();
    return verification_response(outcome);
  });
}

function list_passkeys(request: Request) {
  return PasskeyRequestProgram(function* () {
    const outcome = (
      yield* run_except(
        list_passkeys_program(request.headers.get("cookie")),
      )
    ).value();

    if (Left.is(outcome)) {
      return unauthenticated();
    }

    return json_response({ passkeys: outcome[1] });
  });
}

function rename_passkey(
  request: Request,
  id: string,
) {
  return PasskeyRequestProgram(function* () {
    const body = yield* parsed_body(request);

    if (body instanceof Response) {
      return body;
    }

    const parsed = parse_rename_request(body).value();

    if (Invalid.is(parsed)) {
      const [, issues] = parsed;
      return validation_response(issues);
    }

    const [, name] = parsed;
    const outcome = (
      yield* run_except(rename_passkey_program({
        cookieHeader: request.headers.get("cookie"),
        id,
        name,
      }))
    ).value();

    if (!Left.is(outcome)) {
      return no_content();
    }

    switch (outcome[1][0]) {
      case "unauthenticated":
        return unauthenticated();
      case "not_found":
        return error_response("not_found", `passkey not found: ${id}`, 404);
      case "invalid":
        return error_response(
          "invalid_request",
          "passkey name must contain 1 to 64 characters",
          400,
        );
      default:
        return unexpected_passkey_failure(outcome[1]);
    }
  });
}

function delete_passkey(
  request: Request,
  id: string,
) {
  return PasskeyRequestProgram(function* () {
    const outcome = (
      yield* run_except(delete_passkey_program({
        cookieHeader: request.headers.get("cookie"),
        id,
      }))
    ).value();

    if (!Left.is(outcome)) {
      return no_content();
    }

    if (outcome[1][0] === "unauthenticated") {
      return unauthenticated();
    }

    if (outcome[1][0] === "not_found") {
      return error_response("not_found", `passkey not found: ${id}`, 404);
    }

    return unexpected_passkey_failure(outcome[1]);
  });
}

function parsed_body(request: Request) {
  return PasskeyRequestProgram(function* () {
    const parsed = yield* from_fn(() => read_json(request));

    if (parsed[0] === "too_large") {
      return error_response("invalid_request", "request body is too large", 413);
    }

    if (parsed[0] === "bad_json") {
      return error_response("bad_json", parsed[1], 400);
    }

    return parsed[1];
  });
}

function options_response<options>(
  outcome: Either<PasskeyFailure, PasskeyOptions<options>>,
): Response {
  if (!Left.is(outcome)) {
    return json_response(outcome[1]);
  }

  switch (outcome[1][0]) {
    case "unauthenticated":
      return unauthenticated();
    case "recent_email_required":
      return error_response(
        "recent_email_required",
        "recent email authentication is required",
        403,
      );
    case "no_passkeys":
      return error_response(
        "no_passkeys",
        "user does not have a passkey",
        404,
      );
    case "rate_limited":
      return rate_limited_response(
        "rate_limited",
        "too many passkey login attempts",
      );
    default:
      return unexpected_passkey_failure(outcome[1]);
  }
}

function rate_limited_response(code: string, message: string): Response {
  const response = error_response(code, message, 429);
  response.headers.set("retry-after", "60");
  return response;
}

function verification_response(
  outcome: Either<PasskeyFailure, PasskeyVerification>,
): Response {
  if (!Left.is(outcome)) {
    return json_response(
      { principal: outcome[1].principal },
      200,
      outcome[1].setCookie,
    );
  }

  switch (outcome[1][0]) {
    case "invalid":
      return error_response(
        "invalid_or_expired_ceremony",
        "passkey ceremony is invalid or expired",
        400,
      );
    case "unauthenticated":
      return unauthenticated();
    case "recent_email_required":
      return error_response(
        "recent_email_required",
        "recent email authentication is required",
        403,
      );
    default:
      return unexpected_passkey_failure(outcome[1]);
  }
}

async function run_passkey_request(
  program: Effect<PasskeyRequestRequirements, Response>,
  runtime: PasskeyRuntime,
  policy: PasskeyPolicy,
  request: {
    readonly method: string;
    readonly path: string;
  },
): Promise<Response> {
  const [response, audit] = await Effect.interpret(program)
    .handle((effect) => run_router(effect, passkey_route))
    .handle((effect) =>
      run_reader(route_request_reader, effect, request)
    )
    .handle((effect) => run_passkey_identity(effect, runtime))
    .handle((effect) => run_passkey_rate_limit(effect, runtime))
    .handle((effect) => run_passkey_repository(effect, runtime))
    .handle((effect) => run_passkey_webauthn(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(passkeyPolicy, effect, policy))
    .handle((effect) =>
      run_writer(passkeyAudit, effect, ArrayT<PasskeyAuditEvent>([]))
    )
    .run(run_task);

  emit_audit(audit.value());
  return response;
}

function passkey_config(env: PasskeyEnv): PasskeyConfig {
  const relying_party = Applicative.lift(
    (
      origin,
      rp_id,
    ): { readonly origin: OriginPolicy; readonly rp_id: string } => ({
      origin,
      rp_id,
    }),
    parse_application_origin("EXPECTED_ORIGIN", env.EXPECTED_ORIGIN),
    parse_non_empty("RP_ID", env.RP_ID),
  );
  const parsed = Applicative.lift(
    (
      config: { readonly origin: OriginPolicy; readonly rp_id: string },
      _rp_name,
    ) => config,
    relying_party,
    parse_non_empty("RP_NAME", env.RP_NAME),
  ).value();

  if (Invalid.is(parsed)) {
    const [, issues] = parsed;
    throw configuration_error(issues);
  }

  const [, config] = parsed;
  const origin_url = new URL(config.origin[1]);

  if (origin_url.hostname === config.rp_id) {
    return { origin: config.origin };
  }

  throw configuration_error([{
    field: "RP_ID",
    message:
      `${config.rp_id} does not match origin hostname ${origin_url.hostname}`,
  }]);
}

function request_expected_origin(
  policy: OriginPolicy,
  request: Request,
): string {
  const allowed_origin = resolve_allowed_origin(
    policy,
    request.headers.get("origin"),
  ).value();

  if (Just.is(allowed_origin)) {
    return allowed_origin[1];
  }

  return policy[1];
}

function parse_user_deleted_event(value: unknown): UserDeletedEvent | null {
  if (
    !is_record(value) ||
    value.version !== 1 ||
    value.type !== "user.deleted" ||
    !is_uuid(value.eventId) ||
    !is_uuid(value.userId) ||
    typeof value.occurredAt !== "string" ||
    !Number.isFinite(Date.parse(value.occurredAt))
  ) {
    return null;
  }

  return {
    version: 1,
    eventId: value.eventId,
    type: "user.deleted",
    userId: value.userId,
    occurredAt: value.occurredAt,
  };
}

function is_uuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
      .test(value);
}

function unauthenticated(): Response {
  return error_response("unauthenticated", "session is not authenticated", 401);
}

function route_failure_response(failure: RouteFailure): Response {
  if (failure[0] === "method_not_allowed") {
    return error_response(
      "method_not_allowed",
      `method not allowed: ${failure[1]}`,
      405,
    );
  }

  return error_response(
    "not_found",
    `route not found: ${failure[1]}`,
    404,
  );
}

async function execute<
  requirements extends PasskeyRequirements,
  result,
>(
  program: Effect<requirements, result>,
  env: PasskeyEnv,
): Promise<PasskeyExecution<PasskeyFailure, result>> {
  const execution = await run_passkey_program(
    program,
    create_passkey_runtime(env),
  );

  emit_audit(execution.audit);
  return execution;
}

function unexpected_passkey_failure(failure: PasskeyFailure): never {
  throw new Error(`unexpected passkey failure ${failure[0]}`);
}

function emit_audit(events: readonly PasskeyAuditEvent[]): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}
