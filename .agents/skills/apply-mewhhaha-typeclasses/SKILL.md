---
name: apply-mewhhaha-typeclasses
description: Design, implement, and review this repository's TypeScript and Cloudflare Worker code using @mewhhaha/typeclasses 0.8.0 beyond basic Program wrappers. Use for changes to identity, email-auth, passkey-auth, HTTP parsing, domain errors, capabilities, interpreters, observability, property tests, or build configuration, and for audits of Validation, Maybe, Either, Fails, Reader or Writer cells, Task composition, QuickCheck, custom effects, and the source transformer.
---

# Apply mewhhaha Typeclasses

Use the smallest lawful abstraction that makes domain sequencing, failure,
configuration, or effects explicit. Do not treat `Program` as only a typed
command bus around ordinary imperative code.

## Establish the API

1. Read `AGENTS.md` and the files being changed plus a neighboring module.
2. Confirm the installed `@mewhhaha/typeclasses` version in the relevant
   `package.json` and lockfile.
3. Read [references/api-and-repository-seams.md](references/api-and-repository-seams.md).
4. Inspect the installed package's `README.md`, tutorial, or granular `.d.ts`
   entrypoint before using an API not covered by the reference.
5. Prefer the installed 0.8.0 declarations over recollection or docs for a
   different version. The library is pre-1.0.

## Classify the computation first

Select abstractions by semantics:

| Need | Use |
| --- | --- |
| Independent boundary checks that must all report | `Validation` with `Applicative.lift` |
| Expected failure that stops a workflow | `Fails`, `fail`, and `run_except` |
| Pure optional value | `Maybe` |
| Pure success or one failure | `Either` |
| Immutable semantic configuration used through nested programs | Reader or a keyed Reader cell |
| Audit, trace, or dry-run output | Writer or a keyed Writer cell |
| Deferred asynchronous work | `Task` through `from_fn` |
| Independent deferred work | Task's applicative composition |
| Dependent steps in one monad | `Do` |
| Broad deterministic invariants | QuickCheck `check` or `check_effect` |
| Mixed built-in and application capabilities | `Program` and `Effect` |
| External system interaction | A focused custom effect and edge interpreter |
| Guaranteed cleanup around handled effects | `Effect.ensuring` |

Keep plain functions for pure transformations that gain nothing from a
context. Maximum practical use means exploiting meaningful composition, not
wrapping every value.

Keep repository-owned function and method names in `snake_case`. Do not use
nullish coalescing or conditional expressions. Use an effect when the choice
belongs to an effectful workflow and an explicit `if` statement for a local
pure choice.

## Design workflows

1. Parse untrusted input once at the HTTP or RPC boundary.
2. Combine independent field parsers applicatively. Do not use `Validation`
   monadically; it intentionally has no `Monad`.
3. Convert valid input into a precise request type before entering the domain
   program.
4. Express expected workflow exits with `Fails<DomainFailure>`. Use raw
   exceptions only for broken invariants or unexpected infrastructure faults.
5. Use `Maybe` or `Either` for pure local decisions. Convert `null`, D1 rows,
   and raw tuples at the interpreter boundary.
6. Yield semantic capabilities from `Program` values. Keep Cloudflare bindings,
   `crypto`, clocks, and console access inside interpreters.
7. Handle Reader, Writer, typed failure, and custom effects explicitly at the
   Worker or test boundary. Call `run_task` last.
8. Convert wrapped values to raw contracts before JSON, D1, Queue, or Worker
   RPC boundaries.

## Apply the abstractions in this repository

Use these seams when the touched behavior warrants them:

- In `identity/src/domain.ts` and every `http.ts`, build field parsers that
  return the shared `FieldValidation` values from
  `typeclasses/validation`. Use `Applicative.lift` for passkey
  ceremony identifiers, names, credential payloads, configuration fields,
  and other independent inputs.
- Define HTTP routes with `static_route` and `dynamic_route` from
  `typeclasses/routing`. Keep path recognition pure with `Maybe`,
  select a route with `Either`, and narrow raw outcomes with `Left.is`,
  `Right.is`, `Just.is`, or `Nothing.is`.
- Make each Worker's `route_request` one request-level `Program`. Yield the
  shared `select_route` Router operation, lift boundary body reads as Tasks,
  and yield domain programs directly. Interpret Router through the
  route-request Reader, then focused capabilities, policy Reader, failure,
  audit Writer, and Task exactly once in `fetch`.
- In all three `program.ts` files, replace expected-result branching such as
  unauthenticated, invalid code, invalid ceremony, rate limited, not found, and
  recent-authentication required with `Fails` where the failure ends the
  workflow. Interpret once with `run_except` at the owning boundary.
- Use `Maybe` for repository lookup absence inside a workflow. Keep `null` only
  at D1 and serialized contract boundaries. Use `from_nullable_task` from
  `typeclasses/task` when a deferred runtime operation resolves to
  a nullable value.
- Use `Either` for a pure operation with one failure channel, including JSON
  decoding or converting a raw external result before it enters a program.
- Use keyed Reader cells for distinct, cross-cutting configuration domains
  such as identity policy, email-link policy, and WebAuthn relying-party
  policy. Keep a direct function parameter when it is one operation's obvious
  input rather than ambient context.
- Use keyed Writer cells for authentication audit events and trace events.
  Interpret them to structured Cloudflare logs in production and collect them
  in tests. Do not use Writer to hide infrastructure errors.
- Split each large `capabilities.ts` interpreter by effect family. Keep clock,
  crypto, repository, delivery, rate-limit, identity RPC, WebAuthn, and event
  effects independently handleable, then compose their handlers at the Worker
  entrypoint.
- Use the shared system algebra for clocks, UUIDs, secure bytes, and SHA-256.
  Do not create Worker-prefixed copies of these operations.
- Use Task applicatives when operations are truly independent and their
  capability semantics permit concurrent execution. The email-address and
  global rate-limit checks are the first candidate. Keep dependent D1 writes,
  session rotation, ceremony consumption, and outbox state transitions
  sequential.
- Use `Do` for dependent steps that all use one monad instance, such as the
  passkey browser client's options, WebAuthn ceremony, and verification
  Tasks. Use `Program.scope<requirements>()` when a generator combines
  differently typed effects; `Do` does not accumulate a custom effect
  requirement union.
- Use `Effect.ensuring` when cleanup must occur after typed failure or Task
  rejection. Keep acquire, use, and release together.
- Exercise programs in tests with small in-memory interpreters, `run_except`,
  Reader values, and collected Writer output. Assert raw public results only
  after the program has been fully interpreted.
- Use `check` for pure invariants and `check_effect` for `Program` invariants.
  Give every property an explicit seed and iteration count. Prefer built-in
  arbitraries and shrinking over hand-written random loops. Keep named edge
  cases as example-based tests.
- Add reusable pure composition patterns to `typeclasses`.
  Shared cross-Worker capabilities such as Router also belong there. Add
  Worker-specific effects to the Worker that owns their interpreter.
- Generate uniquely named Worker environments with `wrangler types`. Pass the
  provider configuration when generating a consumer Worker so RPC methods are
  inferred from the provider entrypoint without assertions.
- Decode browser-client JSON from `unknown` into an `Either` or accumulating
  `Validation`; never assert a response body into a public contract.

## Keep capability algebras honest

- Name operations for domain meaning, not the binding or SDK method.
- Define one operation output type with one interpretation contract.
- Group a capability family only when its operations share one external
  boundary and change together.
- Keep the program's requirement union precise. Add `Uses<AsTask>` only when
  the program directly yields Task values. A custom-effect handler introduces
  its Task lift in the handler's return type; that does not justify adding Task
  to the original program scope.
- Use library narrowing and tagged constructors instead of repeated casts when
  the package provides them.
- Declare stable custom-operation tuples once with
  `Effect.operation<output>()(...)` and send the resulting value. When an
  operation carries a payload built at each call, use
  `Effect.send<OperationType>(...)`. Do not assert tuples with
  `as OperationType`.
- Do not return `Promise` from a Task `.map`; use `.bind` or `from_fn`.
- Use `from_fn` to defer work. Use `from_promise` only when adopting work that
  is intentionally already running.

## Evaluate generator lowering

Generator syntax is the readable source form, but it has runtime replay and
interpretation cost.

1. Run the package transformer in check mode against changed `Do` and `Program`
   files when a supported build integration exists.
2. Prefer `typeclasses_esbuild_plugin({ check: true })` or the matching
   Rollup/Rolldown adapter in a build pipeline that exposes plugins.
3. Do not claim lowering is active merely because Wrangler uses esbuild
   internally. Verify the plugin or transformed source is actually in the
   bundle path.
4. Leave unsupported control flow untransformed and report its diagnostic.
   Refactor it only when readability and behavior remain clear.

## Reject false fits

- Do not use `Stm` for D1 transactions, session rotation, or cross-request
  coordination. It is synchronous and isolate-local.
- Do not use `State` for persistent users, sessions, ceremonies, or passkeys.
- Do not use Web Worker pools in Cloudflare workerd; the documented pool API
  requires browser Worker globals.
- Do not pass wrapped dictionaries through structured clone, Worker RPC, D1,
  Queue, or JSON.
- Do not replace a clear three-line pure function with an abstract typeclass
  pipeline.
- Do not make independent work concurrent when ordering or atomicity is part of
  the domain contract.

## Verify the change

Before finishing:

1. Confirm every expected failure is typed and handled exactly once.
2. Confirm independent validation accumulates all applicable field issues.
3. Confirm each custom effect is interpreted only at Worker or test edges.
4. Confirm Reader and Writer cells have unique literal keys declared once.
5. Confirm Task work is deferred and cancellation is passed where available.
6. Confirm QuickCheck properties have reproducible seeds and interpret effects
   only through controlled test runtimes.
7. Run the focused tests, `pnpm check`, and the relevant Wrangler dry-run build.
8. If transformer integration changed, inspect diagnostics and the emitted
   bundle rather than assuming lowering occurred.
