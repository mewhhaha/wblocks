import { ArrayT } from "@mewhhaha/typeclasses/array";
import type { Either } from "@mewhhaha/typeclasses/either";
import { Effect, type Effect as EffectValue } from "@mewhhaha/typeclasses/effects";
import { run_except } from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { run_system_capabilities, type SystemRuntime } from "typeclasses/system";
import {
  run_confirmation_queue_capabilities,
  run_nano_node_capabilities,
  run_receipt_rpc_capabilities,
  run_reconciliation_state_capabilities,
  run_websocket_capabilities,
  type ObserverRuntime,
} from "./capabilities.ts";
import {
  defaultObserverPolicy,
  observerAudit,
  type ObserverAuditEvent,
  observerConfig,
  type ObserverConfig,
  observerPolicy,
  type ObserverPolicy,
} from "./effects.ts";
import type { ObserverFailure, ObserverRequirements } from "./program.ts";

export type ObserverExecution<result> = {
  readonly outcome: Either<ObserverFailure, result>;
  readonly audit: readonly ObserverAuditEvent[];
};

export async function run_observer_program<result>(
  program: EffectValue<ObserverRequirements, result>,
  runtime: ObserverRuntime & SystemRuntime,
  config: ObserverConfig,
  policy: ObserverPolicy = defaultObserverPolicy,
): Promise<ObserverExecution<result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_receipt_rpc_capabilities(effect, runtime))
    .handle((effect) => run_confirmation_queue_capabilities(effect, runtime))
    .handle((effect) => run_nano_node_capabilities(effect, runtime))
    .handle((effect) => run_reconciliation_state_capabilities(effect, runtime))
    .handle((effect) => run_websocket_capabilities(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(observerConfig, effect, config))
    .handle((effect) => run_reader(observerPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(observerAudit, effect, ArrayT<ObserverAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}
