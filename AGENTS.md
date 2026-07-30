# Project-specific coding instructions

## Typeclasses and effects

Use `@mewhhaha/typeclasses` to the maximum practical extent.

- Express application workflows as `Program` values instead of directly
  executing effects.
- Represent clocks, randomness, cryptography, persistence, email delivery,
  rate limits, queues, WebAuthn, and Worker RPC as explicit effects.
- Interpret effects only at Worker entrypoints and test boundaries.
- Use `Reader` for immutable configuration and runtime dependencies, `Task`
  for asynchronous execution, and `Validation` for accumulating boundary
  errors.
- Keep domain decisions inside programs and Cloudflare APIs inside runtime
  interpreters.
- Do not bypass an existing effect with direct I/O for convenience.
- Prefer precise effect requirements and result types over exceptions for
  expected domain failures.
- Generate Worker environments with `wrangler types`, including provider
  configurations for typed RPC service bindings. Do not hand-write `Env`
  interfaces or cast service bindings.
- Decode client-side JSON from `unknown` with `Either` or `Validation` before
  returning a public type.

## Control-flow syntax

- Do not use nullish coalescing (`??`) or conditional expressions
  (`condition ? whenTrue : whenFalse`).
- Use an effect when the choice is part of an effectful workflow. Use an
  explicit `if` statement for a local pure choice.

## Function names

- Use `snake_case` for functions and methods owned by this repository.
- Preserve an external name only when implementing or calling a platform or
  third-party API whose contract defines that name.
