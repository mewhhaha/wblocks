import {
  from_nullable,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";
import {
  from_fn,
  type TaskValue,
} from "@mewhhaha/typeclasses/task";

export function from_nullable_task<item>(
  execute: () => Promise<item | null | undefined>,
): TaskValue<MaybeValue<item>> {
  return from_fn(async () => from_nullable(await execute()));
}
