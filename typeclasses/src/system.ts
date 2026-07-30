import {
  Effect,
  has_tag,
  type Operation,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import { type AsTask, from_fn } from "@mewhhaha/typeclasses/task";

const now_operation = Effect.operation<number>()(["system.clock.now"]);
const random_id_operation = Effect.operation<string>()(["system.random.id"]);

export type ClockNow = typeof now_operation;
export type RandomId = typeof random_id_operation;
export type RandomBytes =
  & Operation<Uint8Array<ArrayBuffer>>
  & readonly ["system.random.bytes", { readonly length: number }];
export type Sha256 =
  & Operation<string>
  & readonly ["system.crypto.sha256", { readonly value: string }];

export type SystemCapability =
  | ClockNow
  | RandomBytes
  | RandomId
  | Sha256;

export type SystemRuntime = {
  now(): number;
  random_id(): string;
  random_bytes(length: number): Uint8Array<ArrayBuffer>;
  sha256(value: string): Promise<string>;
};

type WithoutSystemCapability<requirements> =
  requirements extends SystemCapability ? never : requirements;

export function now(): Effect<ClockNow, number> {
  return Effect.send(now_operation);
}

export function random_id(): Effect<RandomId, string> {
  return Effect.send(random_id_operation);
}

export function random_bytes(
  length: number,
): Effect<RandomBytes, Uint8Array<ArrayBuffer>> {
  return Effect.send<RandomBytes>([
    "system.random.bytes",
    { length },
  ]);
}

export function sha256(value: string): Effect<Sha256, string> {
  return Effect.send<Sha256>(["system.crypto.sha256", { value }]);
}

export function random_token(): Effect<RandomBytes, string> {
  return Effect.map(random_bytes(32), encode_base64url);
}

export function run_system_capabilities<requirements, output>(
  effect: Effect<requirements, output>,
  runtime: SystemRuntime,
): Effect<WithoutSystemCapability<requirements> | Uses<AsTask>, output> {
  if (effect[0] === "pure") {
    return Effect.pure(effect[1]);
  }

  if (has_tag(effect[1], "system.clock.now")) {
    return run_system_capabilities(effect[2](runtime.now()), runtime);
  }

  if (has_tag(effect[1], "system.random.id")) {
    return run_system_capabilities(effect[2](runtime.random_id()), runtime);
  }

  if (has_tag(effect[1], "system.random.bytes")) {
    const input = effect[1][1];

    if (!is_random_bytes_input(input)) {
      throw new Error("system.random.bytes received an invalid payload");
    }

    return run_system_capabilities(
      effect[2](runtime.random_bytes(input.length)),
      runtime,
    );
  }

  if (has_tag(effect[1], "system.crypto.sha256")) {
    const input = effect[1][1];

    if (!is_sha256_input(input)) {
      throw new Error("system.crypto.sha256 received an invalid payload");
    }

    return Effect.bind(
      Effect.lift(from_fn(() => runtime.sha256(input.value))),
      (value) => run_system_capabilities(effect[2](value), runtime),
    );
  }

  return Effect.suspend(
    effect[1] as WithoutSystemCapability<requirements>,
    (value) => run_system_capabilities(effect[2](value), runtime),
  );
}

function encode_base64url(bytes: Uint8Array<ArrayBuffer>): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function is_random_bytes_input(
  value: unknown,
): value is { readonly length: number } {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (!("length" in value)) {
    return false;
  }

  if (typeof value.length !== "number") {
    return false;
  }

  return Number.isSafeInteger(value.length) && value.length > 0;
}

function is_sha256_input(
  value: unknown,
): value is { readonly value: string } {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (!("value" in value)) {
    return false;
  }

  return typeof value.value === "string";
}
