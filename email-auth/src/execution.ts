import { ArrayT } from "@mewhhaha/typeclasses/array";
import type { Either } from "@mewhhaha/typeclasses/either";
import { Effect, type Effect as EffectValue } from "@mewhhaha/typeclasses/effects";
import { run_except } from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { run_system_capabilities } from "@blocks/typeclasses/system";
import {
  type EmailRuntime,
  run_email_delivery,
  run_email_identity,
  run_email_rate_limits,
  run_email_repository,
} from "./capabilities.ts";
import {
  emailAudit,
  type EmailAuditEvent,
  emailPolicy,
  type EmailPolicy,
} from "./effects.ts";
import type {
  EmailFailure,
  EmailRequirements,
} from "./program.ts";

export type EmailExecution<failure, result> = {
  readonly outcome: Either<failure, result>;
  readonly audit: readonly EmailAuditEvent[];
};

export async function run_email_program<
  result,
>(
  program: EffectValue<EmailRequirements, result>,
  runtime: EmailRuntime,
  policy: EmailPolicy,
): Promise<EmailExecution<EmailFailure, result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_email_rate_limits(effect, runtime))
    .handle((effect) => run_email_delivery(effect, runtime))
    .handle((effect) => run_email_repository(effect, runtime))
    .handle((effect) => run_email_identity(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(emailPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(emailAudit, effect, ArrayT<EmailAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}
