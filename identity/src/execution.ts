import { ArrayT } from "@mewhhaha/typeclasses/array";
import type { Either } from "@mewhhaha/typeclasses/either";
import { Effect, type Effect as EffectValue } from "@mewhhaha/typeclasses/effects";
import { run_except } from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { run_system_capabilities } from "typeclasses/system";
import {
  type IdentityEventCapability,
  type IdentityRepositoryRuntime,
  type IdentityRuntime,
  run_identity_events,
  run_identity_outbox,
  run_identity_sessions,
  run_identity_users,
} from "./capabilities.ts";
import {
  defaultIdentityPolicy,
  identityAudit,
  type IdentityAuditEvent,
  identityPolicy,
  type IdentityPolicy,
} from "./effects.ts";
import type { IdentityRequirements } from "./program.ts";
import type { IdentityFailure } from "./program.ts";

export type IdentityExecution<failure, result> = {
  readonly outcome: Either<failure, result>;
  readonly audit: readonly IdentityAuditEvent[];
};

export async function run_identity_program<
  result,
>(
  program: EffectValue<IdentityRequirements, result>,
  runtime: IdentityRuntime,
  policy: IdentityPolicy = defaultIdentityPolicy,
): Promise<IdentityExecution<IdentityFailure, result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_identity_users(effect, runtime))
    .handle((effect) => run_identity_sessions(effect, runtime))
    .handle((effect) => run_identity_outbox(effect, runtime))
    .handle((effect) => run_identity_events(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(identityPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(identityAudit, effect, ArrayT<IdentityAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}

export async function run_identity_repository_program<
  result,
>(
  program: EffectValue<
    Exclude<IdentityRequirements, IdentityEventCapability>,
    result
  >,
  runtime: IdentityRepositoryRuntime,
  policy: IdentityPolicy = defaultIdentityPolicy,
): Promise<IdentityExecution<IdentityFailure, result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_identity_users(effect, runtime))
    .handle((effect) => run_identity_sessions(effect, runtime))
    .handle((effect) => run_identity_outbox(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(identityPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(identityAudit, effect, ArrayT<IdentityAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}
