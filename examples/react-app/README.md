# React authentication example

This package is a complete consumer of the identity, email-auth, and
passkey-auth blocks. It includes:

- a Vite and React account UI;
- email-link login and callback exchange;
- passkey login, enrollment, step-up, rename, and deletion;
- session restoration, logout, global logout, and account deletion;
- a same-origin gateway Worker backed by typed service bindings; and
- an authentication service made from deferred
  `@mewhhaha/typeclasses` `Task` values.

The gateway exposes only the public HTTP Workers. It does not receive admin
or session-issuer bindings.

```text
React browser
    │
    ├── /api/auth/email/* ───────> email-auth
    ├── /api/auth/passkeys* ─────> passkey-auth
    └── /api/auth/* ─────────────> identity
             example gateway service bindings
```

## How the integration is divided

[`src/auth.ts`](src/auth.ts) is the reusable browser integration. The
existing block clients perform boundary decoding and WebAuthn ceremonies.
The service composes their dependent asynchronous operations as `Task`
values. Calling a service method does not start network or WebAuthn work;
React starts it explicitly with `.run()`.

[`src/app.tsx`](src/app.tsx) is the UI interpreter. It owns browser lifecycle,
form state, feedback, and the decision to run each task. The callback reads
the one-time code from the URL fragment, exchanges it, then removes it from
browser history.

[`src/worker.ts`](src/worker.ts) is the deployment gateway. Route selection
and forwarding are a `Program`; the Router and service-binding capability are
interpreted at `fetch`. [`wrangler.jsonc`](wrangler.jsonc) serves the Vite
build as a single-page application and runs the Worker first only for
`/api/auth/*`.

## Run it locally

Requirements:

- install dependencies from the repository root with `pnpm install`.

Email Sending is locally simulated during development. Requesting a sign-in
link writes the email to the Worker logs and stores its text and HTML bodies
in temporary files instead of contacting a real inbox. Deployed Workers still
use Cloudflare Email Sending normally.

From the repository root, create each public Worker's local variables file:

```sh
cp identity/.dev.vars.example identity/.dev.vars
cp email-auth/.dev.vars.example email-auth/.dev.vars
cp passkey-auth/.dev.vars.example passkey-auth/.dev.vars
```

The Cloudflare Vite plugin loads development variables relative to each
auxiliary Worker's configuration. One variables file beside the primary
gateway would not override the authentication Workers.

The provided values use the port-independent `http://localhost` development
policy. Vite starts on its normal preferred port and chooses another one when
that port is occupied. The Workers accept the actual `http://localhost:<port>`
origin for local requests, email callbacks, and WebAuthn verification.
Non-localhost origins still require an exact HTTPS origin. `RP_ID` is the
hostname only: `localhost`.

Prepare the three local databases in the same persistence directory used by
the development Workers:

```sh
pnpm exec wrangler d1 migrations apply block-identity --local --config identity/wrangler.jsonc --persist-to .wrangler/example
pnpm exec wrangler d1 migrations apply block-email-auth --local --config email-auth/wrangler.jsonc --persist-to .wrangler/example
pnpm exec wrangler d1 migrations apply block-passkey-auth --local --config passkey-auth/wrangler.jsonc --persist-to .wrangler/example
```

Start Vite from the repository root:

```sh
pnpm dev:example
```

Open the HTTP localhost URL printed by Vite. The Cloudflare Vite plugin runs
the gateway and all five authentication Workers in the Workers runtime as one
multi-Worker application. `/api/auth/*` reaches the gateway on the same
origin as the React application, with no fixed port or separate proxy. The
localhost browser exception supports the `Secure` session cookie and WebAuthn
without a local certificate. Use `localhost`, not `127.0.0.1`, because the
development policy is intentionally limited to that hostname.

Submit the email login form and look for the structured
`email.debug_message` entry in the Vite terminal. Its `text` field contains
the complete sign-in URL. This entry is emitted only when the validated
callback uses `http://localhost`; HTTPS deployments never log authentication
links.

The deterministic multi-Worker test harness does not send real email. Run it
when you want to verify the complete email and passkey protocol without a
Cloudflare account:

```sh
pnpm test:harness
```

## Deploy it

Create the D1 databases, queues, and Email Sending domain described in the
repository [integration guide](../../README.md). Replace every placeholder
resource ID and set these values to the final application origin:

```text
identity.PUBLIC_ORIGIN
email-auth.PUBLIC_ORIGIN
email-auth.EMAIL_CALLBACK_URL
passkey-auth.EXPECTED_ORIGIN
passkey-auth.RP_ID
```

For `https://app.example.com`, the callback is
`https://app.example.com/auth/callback` and the RP ID is `app.example.com`.

Deploy the five authentication dependencies before the gateway:

```sh
pnpm exec wrangler deploy --config identity/wrangler.jsonc
pnpm exec wrangler deploy --config identity/email-issuer.wrangler.jsonc
pnpm exec wrangler deploy --config identity/passkey-issuer.wrangler.jsonc
pnpm exec wrangler deploy --config email-auth/wrangler.jsonc
pnpm exec wrangler deploy --config passkey-auth/wrangler.jsonc
pnpm --filter @blocks/example-react build
pnpm --filter @blocks/example-react exec wrangler deploy
```

The Vite build writes deployment configurations for the gateway and every
auxiliary Worker under `examples/react-app/dist`. Wrangler automatically uses
the generated gateway configuration for the final command. The five
dependencies are deployed explicitly because Wrangler deploys only the entry
Worker from a multi-Worker Vite build.

For a custom domain, add the application route to the example gateway:

```jsonc
"routes": [
  { "pattern": "app.example.com/*", "zone_name": "example.com" }
]
```

The gateway owns the broad application route and forwards auth traffic with
service bindings, so the three public authentication Workers do not also
need public routes in this arrangement. If an existing application already
serves that route, copy the three gateway bindings and its effect interpreter
into that application Worker instead of deploying a second gateway.

Regenerate the typed environment after changing service bindings:

```sh
pnpm types:example
```

## Copy only the browser integration

An existing React application can copy `src/auth.ts` and create one service:

```ts
const auth_service = create_browser_auth_service();
```

Run returned tasks only from UI or application boundaries:

```ts
const snapshot = await auth_service.restore_session().run();

if (snapshot === null) {
  show_login();
} else {
  show_account(snapshot);
}
```

The same-origin `/api/auth/*` routes must still exist. Do not put the session
cookie in JavaScript state; it is HTTP-only. The returned principal is for UI
state, while protected application Workers must authenticate the cookie with
the identity verifier RPC before reading user-owned records.
