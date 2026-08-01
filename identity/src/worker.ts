import { WorkerEntrypoint } from "cloudflare:workers";
import { ArrayT } from "@mewhhaha/typeclasses/array";
import { Left } from "@mewhhaha/typeclasses/either";
import {
  Effect,
  Program,
} from "@mewhhaha/typeclasses/effects";
import {
  run_except,
  type WithoutFails,
} from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import {
  configuration_error,
  parse_application_origin,
} from "typeclasses/configuration";
import { run_system_capabilities } from "typeclasses/system";
import {
  route_request_reader,
  run_router,
  select_route,
  type Router,
} from "typeclasses/routing";
import type { AuthenticationResult } from "./contracts.ts";
import type { IdentityConfig } from "./domain.ts";
import {
  error_message,
  error_response,
  identity_route,
  json_response,
  method_not_allowed,
  no_content,
  require_same_origin,
  route_not_found,
  type IdentityRoute,
} from "./http.ts";
import {
  authenticate_recent_method_program,
  authenticate_session_program,
  cleared_session_cookie,
  delete_current_user_program,
  type IdentityFailure,
  logout_program,
  revoke_all_sessions_program,
  scheduled_maintenance_program,
  type IdentityRequirements,
} from "./program.ts";
import {
  run_identity_program,
  type IdentityExecution,
} from "./execution.ts";
import {
  defaultIdentityPolicy,
  identityAudit,
  type IdentityAuditEvent,
  identityPolicy,
} from "./effects.ts";
import {
  type IdentityRuntime,
  run_identity_events,
  run_identity_outbox,
  run_identity_sessions,
  run_identity_users,
} from "./capabilities.ts";
import { create_identity_runtime } from "./runtime.ts";
import {
  authentication_result,
  emit_identity_audit,
} from "./rpc.ts";

type IdentityRequestRequirements =
  | WithoutFails<IdentityRequirements>
  | Router<IdentityRoute>;

const IdentityRequestProgram = Program.scope<IdentityRequestRequirements>();

export default class IdentityWorker extends WorkerEntrypoint<IdentityEnv> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    try {
      return await run_identity_request(
        route_request(request, identity_config(this.env)),
        create_identity_runtime(
          this.env.IDENTITY_DB,
          this.env.USER_DELETED_EVENTS,
        ),
        {
          method: request.method,
          path: url.pathname,
        },
      );
    } catch (error) {
      console.error(JSON.stringify({
        message: "identity request failed",
        method: request.method,
        path: url.pathname,
        error: error_message(error),
      }));
      return error_response("internal_error", "identity service failed", 500);
    }
  }

  override async scheduled(): Promise<void> {
    await execute(scheduled_maintenance_program(), this.env);
  }

  async authenticate_session(
    cookie_header: string | null,
  ): Promise<AuthenticationResult> {
    const execution = await execute(
      authenticate_session_program(cookie_header),
      this.env,
    );
    return authentication_result(execution.outcome);
  }

  async authenticate_recent_email(
    cookie_header: string | null,
  ): Promise<AuthenticationResult> {
    const execution = await execute(
      authenticate_recent_method_program(cookie_header, "email"),
      this.env,
    );
    return authentication_result(execution.outcome);
  }

  async authenticate_recent_passkey(
    cookie_header: string | null,
  ): Promise<AuthenticationResult> {
    const execution = await execute(
      authenticate_recent_method_program(cookie_header, "passkey"),
      this.env,
    );
    return authentication_result(execution.outcome);
  }
}

function route_request(
  request: Request,
  config: IdentityConfig,
) {
  return IdentityRequestProgram(function* () {
    const selected_route = yield* select_route<IdentityRoute>();
    const route = selected_route.value();

    if (Left.is(route)) {
      if (route[1][0] === "method_not_allowed") {
        return method_not_allowed(route[1][1]);
      }

      return route_not_found(route[1][1]);
    }

    switch (route[1]) {
      case "current_session":
        return yield* current_session(request);
      case "logout":
        return yield* logout(request, config);
      case "logout_all":
        return yield* logout_all(request, config);
      case "delete_current_user":
        return yield* delete_current_user(request, config);
    }
  });
}

function current_session(request: Request) {
  return IdentityRequestProgram(function* () {
    const outcome = (
      yield* run_except(
        authenticate_session_program(request.headers.get("cookie")),
      )
    ).value();

    if (Left.is(outcome)) {
      return unauthenticated();
    }

    return json_response({ principal: outcome[1] });
  });
}

function logout(
  request: Request,
  config: IdentityConfig,
) {
  return IdentityRequestProgram(function* () {
    const forbidden = require_same_origin(request, config.publicOrigin);

    if (forbidden !== undefined) {
      return forbidden;
    }

    yield* logout_program(request.headers.get("cookie"));
    return no_content({ "set-cookie": cleared_session_cookie() });
  });
}

function logout_all(
  request: Request,
  config: IdentityConfig,
) {
  return IdentityRequestProgram(function* () {
    const forbidden = require_same_origin(request, config.publicOrigin);

    if (forbidden !== undefined) {
      return forbidden;
    }

    const outcome = (
      yield* run_except(
        revoke_all_sessions_program(request.headers.get("cookie")),
      )
    ).value();

    if (Left.is(outcome)) {
      return unauthenticated();
    }

    return no_content({ "set-cookie": cleared_session_cookie() });
  });
}

function delete_current_user(
  request: Request,
  config: IdentityConfig,
) {
  return IdentityRequestProgram(function* () {
    const forbidden = require_same_origin(request, config.publicOrigin);

    if (forbidden !== undefined) {
      return forbidden;
    }

    const outcome = (
      yield* run_except(
        delete_current_user_program(request.headers.get("cookie")),
      )
    ).value();

    if (Left.is(outcome)) {
      if (outcome[1][0] === "recent_authentication_required") {
        return error_response(
          "recent_authentication_required",
          "recent authentication is required",
          403,
        );
      }

      return unauthenticated();
    }

    return no_content({ "set-cookie": cleared_session_cookie() });
  });
}

async function run_identity_request(
  program: Effect<IdentityRequestRequirements, Response>,
  runtime: IdentityRuntime,
  request: {
    readonly method: string;
    readonly path: string;
  },
): Promise<Response> {
  const [response, audit] = await Effect.interpret(program)
    .handle((effect) => run_router(effect, identity_route))
    .handle((effect) =>
      run_reader(route_request_reader, effect, request)
    )
    .handle((effect) => run_identity_users(effect, runtime))
    .handle((effect) => run_identity_sessions(effect, runtime))
    .handle((effect) => run_identity_outbox(effect, runtime))
    .handle((effect) => run_identity_events(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) =>
      run_reader(identityPolicy, effect, defaultIdentityPolicy)
    )
    .handle((effect) =>
      run_writer(identityAudit, effect, ArrayT<IdentityAuditEvent>([]))
    )
    .run(run_task);

  emit_identity_audit(audit.value());
  return response;
}

function identity_config(env: IdentityEnv): IdentityConfig {
  const parsed = parse_application_origin(
    "PUBLIC_ORIGIN",
    env.PUBLIC_ORIGIN,
  ).value();

  if (Invalid.is(parsed)) {
    const [, issues] = parsed;
    throw configuration_error(issues);
  }

  const [, public_origin] = parsed;
  return { publicOrigin: public_origin };
}

function unauthenticated(): Response {
  return error_response("unauthenticated", "session is not authenticated", 401);
}

async function execute<
  requirements extends IdentityRequirements,
  result,
>(
  program: Effect<requirements, result>,
  env: IdentityEnv,
): Promise<IdentityExecution<IdentityFailure, result>> {
  const execution = await run_identity_program(
    program,
    create_identity_runtime(env.IDENTITY_DB, env.USER_DELETED_EVENTS),
  );

  emit_identity_audit(execution.audit);
  return execution;
}
