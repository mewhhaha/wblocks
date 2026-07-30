import { WorkerEntrypoint } from "cloudflare:workers";
import { ArrayT } from "@mewhhaha/typeclasses/array";
import {
  Left,
  type Either,
} from "@mewhhaha/typeclasses/either";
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
import { run_writer } from "@mewhhaha/typeclasses/writer";
import {
  configuration_error,
  parse_https_origin,
} from "@blocks/typeclasses/configuration";
import { run_system_capabilities } from "@blocks/typeclasses/system";
import {
  route_request_reader,
  run_router,
  select_route,
  type Router,
} from "@blocks/typeclasses/routing";
import type {
  AuthenticationResult,
  IssuedSession,
  Principal,
  SessionIssueResult,
  UserLifecycleResult,
} from "./contracts.ts";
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
  complete_email_authentication_program,
  complete_passkey_authentication_program,
  complete_passkey_step_up_program,
  delete_current_user_program,
  delete_user_by_id_program,
  disable_user_program,
  enable_user_program,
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
        create_identity_runtime(this.env),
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

  async complete_email_authentication(
    email: string,
  ): Promise<SessionIssueResult> {
    const execution = await execute(
      complete_email_authentication_program(email),
      this.env,
    );
    return session_issue_result(execution.outcome);
  }

  async complete_passkey_authentication(
    user_id: string,
  ): Promise<SessionIssueResult> {
    const execution = await execute(
      complete_passkey_authentication_program(user_id),
      this.env,
    );
    return session_issue_result(execution.outcome);
  }

  async complete_passkey_step_up(input: {
    readonly userId: string;
    readonly sessionId: string;
  }): Promise<SessionIssueResult> {
    const execution = await execute(
      complete_passkey_step_up_program(input),
      this.env,
    );
    return session_issue_result(execution.outcome);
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

  async disable_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute(disable_user_program(user_id), this.env);
    return user_lifecycle_result(execution.outcome);
  }

  async enable_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute(enable_user_program(user_id), this.env);
    return user_lifecycle_result(execution.outcome);
  }

  async delete_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute(
      delete_user_by_id_program(user_id),
      this.env,
    );
    return user_lifecycle_result(execution.outcome);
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

  emit_audit(audit.value());
  return response;
}

function identity_config(env: IdentityEnv): IdentityConfig {
  const parsed = parse_https_origin("PUBLIC_ORIGIN", env.PUBLIC_ORIGIN).value();

  if (parsed[0] === "invalid") {
    throw configuration_error(parsed[1]);
  }

  return { publicOrigin: parsed[1] };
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
    create_identity_runtime(env),
  );

  emit_audit(execution.audit);
  return execution;
}

function session_issue_result(
  outcome: Either<IdentityFailure, IssuedSession>,
): SessionIssueResult {
  if (!Left.is(outcome)) {
    return { status: "issued", session: outcome[1] };
  }

  if (outcome[1][0] === "invalid_identity") {
    return { status: "invalid_identity" };
  }

  if (outcome[1][0] === "user_unavailable") {
    return { status: "user_unavailable" };
  }

  return unexpected_identity_failure(outcome[1]);
}

function authentication_result(
  outcome: Either<IdentityFailure, Principal>,
): AuthenticationResult {
  if (Left.is(outcome)) {
    if (outcome[1][0] !== "unauthenticated") {
      return unexpected_identity_failure(outcome[1]);
    }

    return { status: "unauthenticated" };
  }

  return { status: "authenticated", principal: outcome[1] };
}

function user_lifecycle_result(
  outcome: Either<IdentityFailure, void>,
): UserLifecycleResult {
  if (Left.is(outcome)) {
    if (outcome[1][0] !== "not_found") {
      return unexpected_identity_failure(outcome[1]);
    }

    return { status: "not_found" };
  }

  return { status: "updated" };
}

function unexpected_identity_failure(failure: IdentityFailure): never {
  throw new Error(`unexpected identity failure ${failure[0]}`);
}

function emit_audit(events: readonly IdentityAuditEvent[]): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}
