import { ArrayT } from "@mewhhaha/typeclasses/array";
import type { Either } from "@mewhhaha/typeclasses/either";
import { Effect, type Effect as EffectValue } from "@mewhhaha/typeclasses/effects";
import { run_except } from "@mewhhaha/typeclasses/except";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";
import { run_writer } from "@mewhhaha/typeclasses/writer";
import { run_system_capabilities, type SystemRuntime } from "typeclasses/system";
import {
  run_receipt_repository,
  type ReceiptRepositoryRuntime,
} from "./capabilities.ts";
import {
  defaultReceiptPolicy,
  receiptAudit,
  type ReceiptAuditEvent,
  receiptPolicy,
  type ReceiptPolicy,
} from "./effects.ts";
import type { ReceiptFailure, ReceiptRequirements } from "./program.ts";

export type ReceiptExecution<result> = {
  readonly outcome: Either<ReceiptFailure, result>;
  readonly audit: readonly ReceiptAuditEvent[];
};

export async function run_receipt_program<result>(
  program: EffectValue<ReceiptRequirements, result>,
  runtime: ReceiptRepositoryRuntime & SystemRuntime,
  policy: ReceiptPolicy = defaultReceiptPolicy,
): Promise<ReceiptExecution<result>> {
  const [outcome, audit] = await Effect.interpret(program)
    .handle((effect) => run_receipt_repository(effect, runtime))
    .handle((effect) => run_system_capabilities(effect, runtime))
    .handle((effect) => run_reader(receiptPolicy, effect, policy))
    .handle(run_except)
    .handle((effect) =>
      run_writer(receiptAudit, effect, ArrayT<ReceiptAuditEvent>([]))
    )
    .run(run_task);

  return {
    outcome: outcome.value(),
    audit: audit.value(),
  };
}
