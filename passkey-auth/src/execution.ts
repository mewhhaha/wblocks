import { ArrayT } from "@mewhhaha/typeclasses/array";
import type { Either } from "@mewhhaha/typeclasses/either";
import { Effect, type Effect as EffectValue } from "@mewhhaha/typeclasses/effects";
import { run_except } from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { run_system_capabilities } from "@blocks/typeclasses/system";
import {
  type PasskeyRuntime,
  run_passkey_identity,
  run_passkey_rate_limit,
  run_passkey_repository,
  run_passkey_webauthn,
} from "./capabilities.ts";
import {
  defaultPasskeyPolicy,
  passkeyAudit,
  type PasskeyAuditEvent,
  passkeyPolicy,
  type PasskeyPolicy,
} from "./effects.ts";
import type {
  PasskeyFailure,
  PasskeyRequirements,
} from "./program.ts";

export type PasskeyExecution<failure, result> = {
  readonly outcome: Either<failure, result>;
  readonly audit: readonly PasskeyAuditEvent[];
};

export async function run_passkey_program<
  result,
>(
  program: EffectValue<PasskeyRequirements, result>,
  runtime: PasskeyRuntime,
  policy: PasskeyPolicy = defaultPasskeyPolicy,
): Promise<PasskeyExecution<PasskeyFailure, result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_passkey_identity(effect, runtime))
    .handle((effect) => run_passkey_rate_limit(effect, runtime))
    .handle((effect) => run_passkey_repository(effect, runtime))
    .handle((effect) => run_passkey_webauthn(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(passkeyPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(passkeyAudit, effect, ArrayT<PasskeyAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}
