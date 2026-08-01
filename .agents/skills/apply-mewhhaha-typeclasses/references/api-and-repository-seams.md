# Typeclasses API and block-auth seams

Use this reference after reading the skill. It records the installed 0.8.0 API
shapes and the concrete repository opportunities found during the initial
audit.

## Sources

- Installed package:
  `node_modules/.pnpm/@jsr+mewhhaha__typeclasses@0.8.0/node_modules/@jsr/mewhhaha__typeclasses`
- Installed `README.md`, especially Choosing a type, Tagged Values, Build-Time
  Transform, Effects Instead of Transformers, Typed Failure, IO and Task,
  Async and Concurrency, and Validation.
- Installed executable tutorial lessons 7 and 10 through 14.
- Installed granular declarations under `_dist/src`.
- Sibling source guidance in `../typeclasses/LLMS.md` and its
  `case_studies/cloudflare_crud_worker/` Router implementation. Treat these as
  design references and confirm every used API against installed 0.8.0.
- Primary package page: <https://jsr.io/@mewhhaha/typeclasses>

The package is pre-1.0. Check the installed declarations before copying syntax
from a newer package page.

## Validation for independent input

Configure one error semigroup:

```ts
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { Validation } from "@mewhhaha/typeclasses/validation";

type FieldIssue = {
  readonly field: string;
  readonly message: string;
};

const RequestValidation = Validation.with_semigroup<
  readonly FieldIssue[]
>({
  concat(left, right) {
    return [...left, ...right];
  },
});

const request = Applicative.lift(
  (ceremonyId, name, response) => ({ ceremonyId, name, response }),
  parse_ceremony_id(input.ceremonyId),
  parse_passkey_name(input.name),
  parse_registration_response(input.response),
);
```

Use this in passkey request parsing and configuration parsing where fields are
independent. Reuse `FieldValidation` from
`typeclasses/validation` so every Worker accumulates the same
field-issue type.

## Typed workflow failure

Declare failures in the requirement union and stop at the decision point:

```ts
import { Program } from "@mewhhaha/typeclasses/effects";
import {
  fail,
  type Fails,
  run_except,
} from "@mewhhaha/typeclasses/except";

type AuthenticationFailure =
  | readonly ["unauthenticated"]
  | readonly ["recent_email_required"]
  | readonly ["invalid_ceremony"]
  | readonly ["rate_limited"];

type Requirements =
  | PasskeyCapability
  | Fails<AuthenticationFailure>;

const PasskeyProgram = Program.scope<Requirements>();

const program = PasskeyProgram(function* () {
  const authentication = yield* authenticate_session();

  if (authentication.status === "unauthenticated") {
    yield* fail<AuthenticationFailure>(["unauthenticated"]);
  }

  return authentication.principal;
});

const handled = run_except(program);
```

`run_except` derives its `Either` left type from every `Fails` requirement.
Use `attempt` when a rejected promise should become a typed failure and
`from_either` when a pure `Either` should enter the failure channel. Use
`recover` only when the domain defines a real replacement workflow.

Current targets:

- `identity/src/program.ts`: invalid identity, unavailable user,
  unauthenticated, recent authentication required, and not found.
- `email-auth/src/program.ts`: invalid email, rate limited, delivery
  unavailable, invalid code, and unavailable user.
- `passkey-auth/src/program.ts`: unauthenticated, recent email required, no
  passkeys, invalid ceremony, and rate limited.

Keep multi-outcome RPC and HTTP types raw at their public boundary. Interpret
the internal `Either` and return the raw contract there.

## Maybe and Either inside pure logic

Use `Maybe` when absence is the only alternate branch:

```ts
import {
  Just,
  Nothing,
  type MaybeValue,
} from "@mewhhaha/typeclasses/maybe";

let passkey: MaybeValue<PasskeyRecord>;

if (row === null) {
  passkey = Nothing<PasskeyRecord>();
} else {
  passkey = Just(row);
}

return passkey.match({
  Nothing: () => missing,
  Just: (record) => use(record),
});
```

Use `Either` when a pure conversion has one error channel:

```ts
import { Left, Right } from "@mewhhaha/typeclasses/either";

function decode_json(text: string) {
  try {
    return Right(JSON.parse(text) as unknown);
  } catch (error) {
    let message = String(error);

    if (error instanceof Error) {
      message = error.message;
    }

    return Left({
      code: "bad_json" as const,
      message,
    });
  }
}
```

Wrap D1 `null` and SDK results after the external call. Call `.value()` before
returning a Worker RPC value or serializing JSON.

When the nullable value is produced asynchronously, use the shared adapter:

```ts
import { from_nullable_task } from "typeclasses/task";

const passkey = from_nullable_task(
  () => runtime.find_passkey(passkey_id),
);
```

It uses `from_fn`, so the boundary call remains deferred until Task
interpretation, and converts the resolved `null` to `Nothing`.

Use the shared router for pure HTTP route selection:

```ts
import {
  match_route,
  static_route,
  type RouteDefinition,
} from "typeclasses/routing";
import { Left } from "@mewhhaha/typeclasses/either";

type IdentityRoute = "current_session" | "logout";

const identity_routes: readonly RouteDefinition<IdentityRoute>[] = [
  static_route<IdentityRoute>(
    "GET",
    "/api/auth/session",
    "current_session",
  ),
  static_route<IdentityRoute>("POST", "/api/auth/logout", "logout"),
];

const route = match_route(identity_routes, {
  method: request.method,
  path: url.pathname,
}).value();

if (Left.is(route)) {
  return route_failure_response(route[1]);
}
```

Keep the matcher pure: `Maybe` represents whether one definition recognizes
the path, while `Either` represents the selected route or final routing
failure. Expose the act of selecting a route to application programs as the
shared Router effect. This keeps the decision inspectable and replaceable
without turning each URL into its own operation.

```ts
import {
  route_request_reader,
  run_router,
  select_route,
  type Router,
} from "typeclasses/routing";
import { Effect, Program } from "@mewhhaha/typeclasses/effects";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import { run_task } from "@mewhhaha/typeclasses/task";

type RequestRequirements =
  | ApplicationCapability
  | Router<ApplicationRoute>;

const RequestProgram = Program.scope<RequestRequirements>();

function route_request(request: Request) {
  return RequestProgram(function* () {
    const selected_route = yield* select_route<ApplicationRoute>();
    const route = selected_route.value();

    if (Left.is(route)) {
      return route_failure_response(route[1]);
    }

    switch (route[1]) {
      case "current_session":
        return yield* current_session_program(request);
      case "logout":
        return yield* logout_program(request);
    }
  });
}

async fetch(request: Request): Promise<Response> {
  const route_request_value = {
    method: request.method,
    path: new URL(request.url).pathname,
  };

  return Effect.interpret(route_request(request))
    .handle((effect) => run_router(effect, application_route))
    .handle((effect) =>
      run_reader(route_request_reader, effect, route_request_value)
    )
    .handle((effect) => run_application_capabilities(effect, this.env))
    .run(run_task);
}
```

`run_router` handles Router by asking Reader for the route request and invokes
the supplied pure matcher. The request program continues through the selected
domain program, so the Worker performs one interpretation rather than hiding
an endpoint-sized interpretation inside a routed Task.

## Reader cells for semantic configuration

Use cells when configuration domains are distinct and nested programs need
them:

```ts
import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import {
  reader,
  run_reader,
} from "@mewhhaha/typeclasses/reader";

const email_policy = reader<"email-policy", EmailPolicy>();
const public_origin = reader<"public-origin", string>();

type Requirements =
  | Uses<typeof email_policy>
  | Uses<typeof public_origin>
  | EmailCapability;

const EmailProgram = Program.scope<Requirements>();

const request_link = EmailProgram(function* () {
  const ttl = yield* email_policy.asks((policy) => policy.magicLinkTtlMs);
  const origin = yield* public_origin.ask();
  return { ttl, origin };
});

const configured = run_reader(
  public_origin,
  run_reader(email_policy, request_link, email_policy_value),
  origin,
);
```

Declare each literal cell key exactly once. Use cells for policy, not for D1 or
Cloudflare binding objects. A direct parameter remains clearer for an action's
specific identifier or parsed request.

## Writer cells for audit and trace output

Use separate cells when audit and trace output have different meanings:

```ts
import { ArrayT, type AsArray } from "@mewhhaha/typeclasses/array";
import { Program, type Uses } from "@mewhhaha/typeclasses/effects";
import {
  run_writer,
  writer_cell,
} from "@mewhhaha/typeclasses/writer";

type AuditEvent = {
  readonly type: "authentication.completed";
  readonly userId: string;
  readonly method: "email" | "passkey";
};

const audit = writer_cell<"authentication-audit", AsArray, AuditEvent>();

type Requirements = Uses<typeof audit> | IdentityCapability;
const IdentityProgram = Program.scope<Requirements>();

const completed = IdentityProgram(function* () {
  yield* audit.tell(ArrayT([{
    type: "authentication.completed",
    userId,
    method,
  }]));
});

const withAudit = run_writer(
  audit,
  completed,
  ArrayT<AuditEvent>([]),
);
```

Production may emit collected events as structured logs after interpretation;
tests may assert the collected values. Keep unexpected runtime errors in the
exception and structured-error path rather than treating them as Writer
output.

## Deferred and independent Task work

Use `from_fn` so work starts only when `run_task` runs:

```ts
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { from_fn } from "@mewhhaha/typeclasses/task";

const limits = Applicative.lift(
  (addressAllowed, globalAllowed) => ({
    addressAllowed,
    globalAllowed,
  }),
  from_fn(() => runtime.limit_email_address(emailHash)),
  from_fn(() => runtime.limit_email_global()),
);
```

Task's applicative starts independent tasks together. Task's monad sequences
dependent work. Do not use `.map` with an async callback. Do not use
`from_promise` unless the promise is intentionally already running.

The email rate-limit checks are independent. Session replacement, link
consumption, passkey counter update, and outbox transitions are not.

Use `Do` when dependent operations all belong to the same monad:

```ts
import { Do } from "@mewhhaha/typeclasses/typeclasses";

const registration = Do(function* () {
  const options = yield* from_fn(() => request_options());
  const credential = yield* from_fn(() => start_registration(options));
  return yield* from_fn(() => verify_registration(credential));
});
```

Call `.run()` when a raw `Promise` is required. Do not use `Do` to combine
differently parameterized custom `Effect` requirements: its generator is
typed for one monad instance. Use `Program.scope<requirements>()` for that
workflow so the requirement union remains precise.

## QuickCheck for domain invariants

Typeclasses 0.8.0 exports deterministic generators, shrinking, property
checks, and reusable laws from `@mewhhaha/typeclasses/quickcheck`.

Use `check` for pure shared abstractions such as routing:

```ts
const report = check({
  arbitrary: string_arbitrary({ max_length: 80 }),
  seed: 42,
  iterations: 500,
  property: (capture) => route_capture_round_trips(capture),
});
```

Use `check_effect` when the invariant spans a `Program` and several
capabilities:

```ts
await check_effect({
  arbitrary: string_arbitrary({
    alphabet: "abcdefghijklmnopqrstuvwxyz0123456789",
    min_length: 1,
    max_length: 40,
  }),
  seed: 43,
  iterations: 200,
  property: (local_part) =>
    request_email_link_program(`${local_part}@example.com`),
  run: (effect) => run_email_property(effect, controlled_runtime),
});
```

The `run` function is the test boundary. Interpret the generated program
through the same effect handlers as ordinary program tests, with a fresh
in-memory runtime for each iteration. Return `false` when the cross-effect
invariant is violated. Let unexpected interpreter errors throw so
`PropertyFailure` preserves their evidence.

Prefer `integer_arbitrary`, `boolean_arbitrary`, `string_arbitrary`,
`array_arbitrary`, `pair_arbitrary`, and `triple_arbitrary`. Use
`map_arbitrary` when a domain value needs a reversible conversion so shrinking
is preserved. Use `Do(Gen, ...)` only when later generated values depend on
earlier ones.

Property tests complement named scenarios:

- Keep boundary examples for exact failures, expiry limits, and malformed
  input.
- Use properties for invariants over many valid tokens, cookie combinations,
  route captures, email addresses, timestamps, or counters.
- Pin the seed and iteration count in source so failures replay exactly.
- Do not introduce randomness into production effects or use shared D1 state
  across property iterations.

## Focus custom effects by boundary

Typeclasses 0.8.0 provides a cast-free operation constructor. Use it for a
stable operation tuple:

```ts
const now_operation = Effect.operation<number>()(["identity.clock.now"]);

type Now = typeof now_operation;

function now() {
  return Effect.send(now_operation);
}
```

When the payload is constructed per call, retain the explicit operation type
on `send`:

```ts
type GetUser =
  & Operation<MaybeValue<UserRecord>>
  & readonly ["identity.repository.get_user", { readonly id: string }];

function get_user(id: string) {
  return Effect.send<GetUser>([
    "identity.repository.get_user",
    { id },
  ]);
}
```

Do not use `satisfies GetUser` here. It checks the tuple shape but does not
attach the phantom output type for `Effect.send` inference.

The initial audit found these interpreter sizes:

| File | Approximate lines |
| --- | ---: |
| `identity/src/capabilities.ts` | 589 |
| `email-auth/src/capabilities.ts` | 353 |
| `passkey-auth/src/capabilities.ts` | 680 |

The repository splits these by reason to change:

- Identity: clock, crypto, user repository, session repository, outbox, event
  publisher.
- Email: clock, crypto, rate limits, link repository, delivery, identity RPC.
- Passkey: clock, crypto, rate limits, passkey repository, ceremony
  repository, WebAuthn, identity RPC.

Keep each operation tuple tagged and typed with `Operation<output>`. Give each
family its own runtime contract and handler. Compose handlers at Worker and
test entrypoints. Do not put domain branching in handlers.

Clock, UUID, secure-byte, and SHA-256 operations are shared in
`typeclasses/system`; Worker-specific capability files must not
redeclare them.

Use `Effect.ensuring` after other capability handlers when a resource must be
released on success, Task rejection, or typed failure. The finalizer is direct
edge work; do not use it to smuggle ordinary domain effects around the
capability algebra.

## Source transformer

The installed package exports:

```ts
import {
  typeclasses_esbuild_plugin,
  typeclasses_rolldown_plugin,
  typeclasses_rollup_plugin,
} from "@mewhhaha/typeclasses/transform/plugin";
```

Pass `{ check: true }` so unsupported generator shapes fail the build
integration instead of silently retaining overhead.

This repository currently invokes Wrangler directly. Wrangler's internal use
of esbuild does not prove the typeclasses plugin runs. Before enabling the
transformer, establish a supported prebuild or plugin path, verify source maps,
run dry-run bundles, and inspect emitted code for lowered `Program` blocks.

## Explicit exclusions

- `Stm` is synchronous and isolate-local. It cannot replace D1 atomic batches
  or coordinate requests across isolates.
- `State` is appropriate for pure or interpreter-local state, not persistent
  authentication records.
- The documented Web Worker pool is not supported by workerd.
- `Traversable` is useful when one lawful applicative operation applies across
  a structure. Do not use it to obscure ordered outbox or session transitions.
- `Foldable`, `Semigroup`, and `Monoid` should express repeated generic
  combination, not replace a single clear array operation.
