import { WorkerEntrypoint } from "cloudflare:workers";
import { ArrayT } from "@mewhhaha/typeclasses/array";
import { Left } from "@mewhhaha/typeclasses/either";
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
import { parse_email } from "@blocks/identity/email";
import {
  configuration_error,
  parse_application_origin,
  parse_application_url,
  parse_non_empty,
} from "typeclasses/configuration";
import { resolve_allowed_origin } from "typeclasses/http";
import { run_system_capabilities } from "typeclasses/system";
import {
  route_request_reader,
  run_router,
  select_route,
  type Router,
} from "typeclasses/routing";
import {
  type EmailAuthConfig,
  resolve_email_request_config,
} from "./domain.ts";
import {
  email_route,
  error_message,
  error_response,
  json_response,
  method_not_allowed,
  no_content,
  parse_code_request,
  parse_email_request,
  read_json,
  require_same_origin,
  route_not_found,
  type EmailRoute,
  validation_response,
} from "./http.ts";
import {
  type EmailFailure,
  type EmailRequirements,
  request_email_link_program,
  scheduled_maintenance_program,
  verify_email_code_program,
} from "./program.ts";
import {
  type EmailRuntime,
  run_email_delivery,
  run_email_identity,
  run_email_rate_limits,
  run_email_repository,
} from "./capabilities.ts";
import { create_email_runtime } from "./runtime.ts";
import {
  run_email_program,
  type EmailExecution,
} from "./execution.ts";
import {
  default_email_policy,
  emailAudit,
  type EmailAuditEvent,
  emailPolicy,
  type EmailPolicy,
} from "./effects.ts";

export { EmailRateLimiter } from "./rate-limiter.ts";

type EmailRequestRequirements =
  | WithoutFails<EmailRequirements>
  | Router<EmailRoute>
  | Uses<AsTask>;

const EmailRequestProgram = Program.scope<EmailRequestRequirements>();

export default class EmailAuthWorker extends WorkerEntrypoint<EmailEnv> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    try {
      const config = resolve_email_request_config(
        email_auth_config(this.env),
        request.headers.get("origin"),
      );
      return await run_email_request(
        route_request(request, config),
        create_email_runtime(this.env),
        default_email_policy(config),
        {
          method: request.method,
          path: url.pathname,
        },
      );
    } catch (error) {
      console.error(JSON.stringify({
        message: "email authentication request failed",
        method: request.method,
        path: url.pathname,
        error: error_message(error),
      }));
      return error_response(
        "internal_error",
        "email authentication service failed",
        500,
      );
    }
  }

  override async scheduled(): Promise<void> {
    await execute(scheduled_maintenance_program(), this.env);
  }
}

function route_request(
  request: Request,
  config: EmailAuthConfig,
) {
  return EmailRequestProgram(function* () {
    const selected_route = yield* select_route<EmailRoute>();
    const route = selected_route.value();

    if (Left.is(route)) {
      if (route[1][0] === "method_not_allowed") {
        return method_not_allowed(route[1][1]);
      }

      return route_not_found(route[1][1]);
    }

    switch (route[1]) {
      case "request_link":
        return yield* request_email_link(request, config);
      case "verify_code":
        return yield* verify_email_code(request, config);
    }
  });
}

function request_email_link(
  request: Request,
  config: EmailAuthConfig,
) {
  return EmailRequestProgram(function* () {
    const forbidden = require_same_origin(request, config.publicOrigin);

    if (forbidden !== undefined) {
      return forbidden;
    }

    const body = yield* from_fn(() => read_json(request));

    if (body[0] === "too_large") {
      return error_response("request_too_large", "request body is too large", 413);
    }

    if (body[0] === "bad_json") {
      return error_response("bad_json", `invalid JSON: ${body[1]}`, 400);
    }

    const parsed = parse_email_request(body[1]).value();

    if (Invalid.is(parsed)) {
      const [, issues] = parsed;
      return validation_response(issues);
    }

    const [, email] = parsed;
    const outcome = (
      yield* run_except(request_email_link_program(email))
    ).value();

    if (!Left.is(outcome)) {
      return no_content();
    }

    const [, failure] = outcome;

    if (failure[0] === "rate_limited") {
      return rate_limited_response(
        "rate_limited",
        "too many email authentication attempts",
      );
    }

    return error_response(
      "email_unavailable",
      "authentication email could not be sent",
      503,
    );
  });
}

function rate_limited_response(
  code: "rate_limited",
  message: string,
): Response {
  const response = error_response(code, message, 429);
  response.headers.set("retry-after", "60");
  return response;
}

function verify_email_code(
  request: Request,
  config: EmailAuthConfig,
) {
  return EmailRequestProgram(function* () {
    const forbidden = require_same_origin(request, config.publicOrigin);

    if (forbidden !== undefined) {
      return forbidden;
    }

    const body = yield* from_fn(() => read_json(request));

    if (body[0] === "too_large") {
      return error_response("request_too_large", "request body is too large", 413);
    }

    if (body[0] === "bad_json") {
      return error_response("bad_json", `invalid JSON: ${body[1]}`, 400);
    }

    const parsed = parse_code_request(body[1]).value();

    if (Invalid.is(parsed)) {
      return error_response(
        "invalid_or_expired_code",
        "email authentication code is invalid or expired",
        401,
      );
    }

    const [, code] = parsed;
    const outcome = (
      yield* run_except(verify_email_code_program(code))
    ).value();

    if (!Left.is(outcome)) {
      const [, authentication] = outcome;
      return json_response(
        { principal: authentication.principal },
        200,
        authentication.setCookie,
      );
    }

    const [, failure] = outcome;

    if (failure[0] === "invalid_code") {
      return error_response(
        "invalid_or_expired_code",
        "email authentication code is invalid or expired",
        401,
      );
    }

    return error_response(
      "user_unavailable",
      "user cannot be authenticated",
      403,
    );
  });
}

async function run_email_request(
  program: Effect<EmailRequestRequirements, Response>,
  runtime: EmailRuntime,
  policy: EmailPolicy,
  request: {
    readonly method: string;
    readonly path: string;
  },
): Promise<Response> {
  const [response, audit] = await Effect.interpret(program)
    .handle((effect) => run_router(effect, email_route))
    .handle((effect) =>
      run_reader(route_request_reader, effect, request)
    )
    .handle((effect) => run_email_rate_limits(effect, runtime))
    .handle((effect) => run_email_delivery(effect, runtime))
    .handle((effect) => run_email_repository(effect, runtime))
    .handle((effect) => run_email_identity(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(emailPolicy, effect, policy))
    .handle((effect) =>
      run_writer(emailAudit, effect, ArrayT<EmailAuditEvent>([]))
    )
    .run(run_task);

  emit_audit(audit.value());
  return response;
}

function email_auth_config(env: EmailEnv): EmailAuthConfig {
  const urls = Applicative.lift(
    (publicOrigin, callback): EmailAuthConfig => ({
      publicOrigin,
      emailCallbackUrl: callback.toString(),
    }),
    parse_application_origin("PUBLIC_ORIGIN", env.PUBLIC_ORIGIN),
    parse_application_url("EMAIL_CALLBACK_URL", env.EMAIL_CALLBACK_URL),
  );
  const sender = Applicative.lift(
    (address, name) => ({ address, name }),
    parse_non_empty("EMAIL_FROM_ADDRESS", env.EMAIL_FROM_ADDRESS),
    parse_non_empty("EMAIL_FROM_NAME", env.EMAIL_FROM_NAME),
  );
  const parsed = Applicative.lift(
    (config: EmailAuthConfig, _sender: {
      readonly address: string;
      readonly name: string;
    }) => config,
    urls,
    sender,
  ).value();

  if (Invalid.is(parsed)) {
    const [, issues] = parsed;
    throw configuration_error(issues);
  }

  const sender_address = parse_email(env.EMAIL_FROM_ADDRESS).value();

  if (Invalid.is(sender_address)) {
    const [, issues] = sender_address;
    throw configuration_error(issues.map((issue) => ({
      field: "EMAIL_FROM_ADDRESS",
      message: issue.message,
    })));
  }

  const [, config] = parsed;
  const callback = new URL(config.emailCallbackUrl);
  const allowed_callback_origin = resolve_allowed_origin(
    config.publicOrigin,
    callback.origin,
  ).value();

  if (Just.is(allowed_callback_origin)) {
    return config;
  }

  throw configuration_error([{
    field: "EMAIL_CALLBACK_URL",
    message:
      `must use PUBLIC_ORIGIN ${parsed[1].publicOrigin[1]}, received ${env.EMAIL_CALLBACK_URL}`,
  }]);
}

async function execute<
  requirements extends EmailRequirements,
  result,
>(
  program: Effect<requirements, result>,
  env: EmailEnv,
): Promise<EmailExecution<EmailFailure, result>> {
  const config = email_auth_config(env);
  const execution = await run_email_program(
    program,
    create_email_runtime(env),
    default_email_policy(config),
  );

  emit_audit(execution.audit);
  return execution;
}

function emit_audit(events: readonly EmailAuditEvent[]): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}
