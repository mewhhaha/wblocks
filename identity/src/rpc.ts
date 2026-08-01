import {
  Left,
  type Either,
} from "@mewhhaha/typeclasses/either";
import type { Effect } from "@mewhhaha/typeclasses/effects";
import type { IdentityEventCapability } from "./capabilities.ts";
import type {
  AuthenticationResult,
  IssuedSession,
  Principal,
  SessionIssueResult,
  UserLifecycleResult,
} from "./contracts.ts";
import type { IdentityAuditEvent } from "./effects.ts";
import {
  run_identity_repository_program,
  type IdentityExecution,
} from "./execution.ts";
import type {
  IdentityFailure,
  IdentityRequirements,
} from "./program.ts";
import { create_identity_repository_runtime } from "./runtime.ts";

export function session_issue_result(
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

export function authentication_result(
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

export function user_lifecycle_result(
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

export function emit_identity_audit(
  events: readonly IdentityAuditEvent[],
): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}

export async function execute_identity_repository<result>(
  program: Effect<
    Exclude<IdentityRequirements, IdentityEventCapability>,
    result
  >,
  database: D1Database,
): Promise<IdentityExecution<IdentityFailure, result>> {
  const execution = await run_identity_repository_program(
    program,
    create_identity_repository_runtime(database),
  );

  emit_identity_audit(execution.audit);
  return execution;
}

function unexpected_identity_failure(failure: IdentityFailure): never {
  throw new Error(`unexpected identity failure ${failure[0]}`);
}
