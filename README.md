# Authentication building blocks for Cloudflare Workers

This repository contains three Workers that can be copied into an application:

- `identity` owns users, sessions, account state, and the session cookie.
- `email-auth` proves control of an email address with a one-time sign-in link.
- `passkey-auth` proves possession of a passkey for login or step-up
  authentication.

Email and passkey authentication are peers. Neither owns users or sessions.
After verifying a proof, each calls `identity` through a private service
binding and receives an identity-owned session.

```text
Browser
  ├─ /api/auth/session, /logout, /user ──────────────> identity
  ├─ /api/auth/email/* ──────────────────────────────> email-auth
  │                                                       │
  └─ /api/auth/passkeys/* ───────────────────────────> passkey-auth
                                                          │
                           private Worker RPC <────────────┘
                                      │
                                   identity
                                      │
                              user.deleted queue
                                      │
                                passkey-auth
```

All application workflows use the effect and monadic system from
`@mewhhaha/typeclasses`. Clocks, randomness, cryptography, D1, email delivery,
rate limits, queues, WebAuthn, and Worker RPC are explicit effects interpreted
at Worker or test boundaries.

Each block follows the same extension path:

1. `http.ts` converts a request path and method into a route with `Either`.
   Request fields are parsed into trusted values with applicative
   `Validation`.
2. `worker.ts` builds the complete request as one `Program`. Routing, body
   reads, domain workflows, typed failures, and response construction stay in
   that program. `fetch` interprets Router, the route-request Reader, focused
   capability families, policy Reader, audit Writer, and Task once.
3. `program.ts` contains domain workflows. Expected exits such as an expired
   code, missing session, or exhausted rate limit use `Fails`; they are not
   exceptions or ordinary success values.
4. `effects.ts` declares a keyed Reader policy and Writer audit stream.
5. `capabilities.ts` declares focused external operation families, while
   `runtime.ts` implements them with Cloudflare bindings. Shared clock,
   secure-random, and SHA-256 effects live in `typeclasses`.
6. `execution.ts` supplies the runtime and policy, handles typed failure,
   collects audit events, and runs the resulting `Task`.

The passkey browser client uses `Do` to sequence each dependent Task: fetch
ceremony options, invoke WebAuthn, then verify the resulting credential.

This is the intended customization seam. Add a domain operation to the
program and its capability algebra, then implement it at the runtime edge.
Do not call a Cloudflare binding directly from a program. Change defaults
such as session, recent-authentication, email-link, or ceremony lifetimes in
the corresponding policy value in `effects.ts`.

## What the blocks provide

Both login methods return the same `Principal`:

```ts
type Principal = {
  user: {
    id: string;
    email: string;
    createdAt: string;
    updatedAt: string;
  };
  session: {
    id: string;
    expiresAt: string;
    emailVerifiedAt: string | null;
    passkeyVerifiedAt: string | null;
  };
};
```

Use `principal.user.id` as the stable foreign key for profiles,
organizations, subscriptions, and other application records. The first
successful email authentication creates the user. Passkey registration
therefore requires a recently email-authenticated session.

These blocks do not implement application authorization, organization
membership, profile fields, or deletion of application-owned records.

## 1. Copy and install the Workers

Copy `identity`, `email-auth`, `passkey-auth`, and `typeclasses` into the
target workspace. The local `@blocks/typeclasses` package contains the
shared Router, bounded HTTP parsing, system effects, deferred
`Task`-to-`Maybe` boundary adapter, and applicative `Validation` patterns used
by all three Workers. Keep their workspace dependencies and the pinned
`@mewhhaha/typeclasses` dependency.

The blocks are pinned to `@mewhhaha/typeclasses` 0.7.3.

If passkeys are not needed yet, omit `passkey-auth`. Identity and email auth
form a complete email-link login system on their own.

```sh
pnpm install
```

The browser clients are:

```ts
import { create_identity_client } from "@blocks/identity/client";
import { create_email_auth_client } from "@blocks/email-auth/client";
import { create_passkey_client } from "@blocks/passkey-auth/client";
```

These packages are intended to live in the application's workspace. They are
not published packages.

## 2. Create Cloudflare resources

Create one D1 database for each deployed Worker and a deletion queue when
passkeys are enabled:

```sh
pnpm exec wrangler d1 create block-identity
pnpm exec wrangler d1 create block-email-auth
pnpm exec wrangler d1 create block-passkey-auth
pnpm exec wrangler queues create block-auth-user-deleted
```

Replace the placeholder database IDs in the corresponding `wrangler.jsonc`
files:

| Worker | Binding | Database |
| --- | --- | --- |
| `identity` | `IDENTITY_DB` | `block-identity` |
| `email-auth` | `EMAIL_DB` | `block-email-auth` |
| `passkey-auth` | `PASSKEY_DB` | `block-passkey-auth` |

Enable Cloudflare Email Sending and verify the address configured as
`EMAIL_FROM_ADDRESS`. The same address must appear in
`allowed_sender_addresses`.

Set the application-specific variables:

| Worker | Variable | Example | Requirement |
| --- | --- | --- | --- |
| identity | `PUBLIC_ORIGIN` | `https://app.example.com` | Exact browser origin |
| email | `PUBLIC_ORIGIN` | `https://app.example.com` | Same value as identity |
| email | `EMAIL_CALLBACK_URL` | `https://app.example.com/auth/callback` | HTTPS page on `PUBLIC_ORIGIN` |
| email | `EMAIL_FROM_ADDRESS` | `auth@example.com` | Verified sender |
| email | `EMAIL_FROM_NAME` | `Example App` | Sender display name |
| passkey | `EXPECTED_ORIGIN` | `https://app.example.com` | Same browser origin |
| passkey | `RP_ID` | `app.example.com` | Origin hostname |
| passkey | `RP_NAME` | `Example App` | Name in browser prompts |

Email and passkey Workers both need a service binding to identity:

```jsonc
{
  "services": [
    {
      "binding": "IDENTITY",
      "service": "block-identity"
    }
  ]
}
```

Identity produces deletion events and passkey-auth consumes them. The queue
name in both Worker configurations must match the created queue.

Apply every deployed schema:

```sh
pnpm exec wrangler d1 migrations apply block-identity --remote --config identity/wrangler.jsonc
pnpm exec wrangler d1 migrations apply block-email-auth --remote --config email-auth/wrangler.jsonc
pnpm exec wrangler d1 migrations apply block-passkey-auth --remote --config passkey-auth/wrangler.jsonc
```

## 3. Route and deploy the Workers

Serve every authentication route from the application origin. This is
required by origin checks, the secure cookie, and WebAuthn.

Add routes like these to the respective configurations:

```jsonc
// identity/wrangler.jsonc
"routes": [
  { "pattern": "app.example.com/api/auth/session", "zone_name": "example.com" },
  { "pattern": "app.example.com/api/auth/logout", "zone_name": "example.com" },
  { "pattern": "app.example.com/api/auth/logout-all", "zone_name": "example.com" },
  { "pattern": "app.example.com/api/auth/user", "zone_name": "example.com" }
]
```

```jsonc
// email-auth/wrangler.jsonc
"routes": [
  { "pattern": "app.example.com/api/auth/email/*", "zone_name": "example.com" }
]
```

```jsonc
// passkey-auth/wrangler.jsonc
"routes": [
  { "pattern": "app.example.com/api/auth/passkeys*", "zone_name": "example.com" }
]
```

Deploy identity first because both authentication methods bind to it:

```sh
pnpm exec wrangler deploy --config identity/wrangler.jsonc
pnpm exec wrangler deploy --config email-auth/wrangler.jsonc
pnpm exec wrangler deploy --config passkey-auth/wrangler.jsonc
```

## 4. Integrate email login

Create the identity and email clients. An empty base URL uses the current
origin and is the recommended configuration:

```ts
import { create_identity_client } from "@blocks/identity/client";
import { create_email_auth_client } from "@blocks/email-auth/client";

export const identity = create_identity_client();
export const email_auth = create_email_auth_client();
```

Request the sign-in link from the login form:

```ts
async function submit_email(email: string) {
  await email_auth.request_email_link(email);
  show_message("Check your email for a sign-in link.");
}
```

The link expires after 10 minutes and works once. Its raw code is in the URL
fragment, so the callback page request does not send the code to the server.

On the page configured by `EMAIL_CALLBACK_URL`, exchange the fragment:

```ts
const parameters = new URLSearchParams(location.hash.slice(1));
const code = parameters.get("code");

if (code === null) {
  show_error("This sign-in link is missing its code.");
} else {
  try {
    const principal = await email_auth.verify_email_code(code);
    set_current_principal(principal);
    location.assign("/account");
  } finally {
    history.replaceState(null, "", location.pathname);
  }
}
```

Successful verification sets the secure, HTTP-only
`__Host-block-auth` cookie. Restore display state when the application starts:

```ts
const principal = await identity.get_session();

if (principal === null) {
  show_signed_out_navigation();
} else {
  set_current_principal(principal);
}
```

Frontend session state is only for display. Authorization must still happen
in the Worker serving protected application records.

Session and account actions belong to the identity client:

```ts
await identity.logout();
await identity.logout_all();
await identity.delete_current_user();
```

Account deletion requires email or passkey authentication within the last 10
minutes. Delete or anonymize application-owned records separately.

## 5. Protect application Worker routes

Bind trusted application Workers directly to identity:

```jsonc
{
  "services": [
    {
      "binding": "IDENTITY",
      "service": "block-identity"
    }
  ]
}
```

Generate the application Worker's environment with both its configuration and
identity's configuration. Wrangler then produces the typed service binding;
do not hand-write or cast it:

```sh
pnpm exec wrangler types \
  --config application/wrangler.jsonc \
  --config identity/wrangler.jsonc \
  --env-interface ApplicationEnv \
  application/worker-configuration.d.ts
```

Authenticate the incoming cookie before reading protected records:

```ts
async function account_response(
  request: Request,
  env: ApplicationEnv,
): Promise<Response> {
  const authentication = await env.IDENTITY.authenticate_session(
    request.headers.get("cookie"),
  );

  if (authentication.status === "unauthenticated") {
    return Response.json(
      { error: { code: "unauthenticated" } },
      { status: 401 },
    );
  }

  const principal = authentication.principal;
  const profile = await env.APP_DB.prepare(
    "SELECT display_name FROM profiles WHERE user_id = ?",
  ).bind(principal.user.id).first();

  return Response.json({ principal, profile });
}
```

Sensitive routes can require a specific recent authentication method:

```ts
await env.IDENTITY.authenticate_recent_email(cookieHeader);
await env.IDENTITY.authenticate_recent_passkey(cookieHeader);
```

Both return `{ status: "authenticated", principal }` or
`{ status: "unauthenticated" }`. Object unions survive Worker RPC without
tuple-position assumptions. A normal session does not prove that a particular
method was used recently.

## 6. Add passkeys

Create the browser client:

```ts
import { create_passkey_client } from "@blocks/passkey-auth/client";

export const passkeys = create_passkey_client();
```

Registering a passkey requires recent email authentication:

```ts
const principal = await passkeys.register("Personal laptop");
set_current_principal(principal);
```

If the API returns `recent_email_required`, repeat email authentication and
then retry registration.

A registered passkey can be a primary login method:

```ts
const principal = await passkeys.login();
set_current_principal(principal);
```

For conditional browser autofill, render a compatible input and start login
while rendering the page:

```html
<input name="email" type="email" autocomplete="username webauthn">
```

```ts
await passkeys.login({ useBrowserAutofill: true });
```

Email remains the recovery and enrollment path.

Use passkey step-up immediately before a sensitive operation:

```ts
const principal = await passkeys.step_up();
set_current_principal(principal);
await submit_sensitive_change();
```

The Worker handling `submit_sensitive_change` must call
`authenticate_recent_passkey`. Step-up rotates the session cookie, so replace
any cached principal with the returned value.

Manage registered credentials through the same client:

```ts
const registered = await passkeys.list();
const firstPasskey = registered[0];

if (firstPasskey !== undefined) {
  await passkeys.rename(firstPasskey.id, "Work laptop");
  await passkeys.delete(firstPasskey.id);
}
```

When identity deletes a user, its transactional outbox publishes a
`user.deleted` event from scheduled background maintenance. Delivery is
retried from the outbox and never extends the account-deletion request path.
Passkey-auth consumes the event and removes the user's credentials.

## Trusted identity RPC

Application Workers may use these identity methods:

```ts
authenticate_session(cookieHeader)
authenticate_recent_email(cookieHeader)
authenticate_recent_passkey(cookieHeader)
disable_user(userId)
enable_user(userId)
delete_user(userId)
```

Disabling a user revokes active sessions. The three completion methods are for
authentication Workers only:

```ts
complete_email_authentication(email)
complete_passkey_authentication(userId)
complete_passkey_step_up({ userId, sessionId })
```

Do not expose completion methods through an application HTTP endpoint. A
caller with access to them can assert that authentication has already
succeeded.

## HTTP reference

| Owner | Method | Route | Purpose |
| --- | --- | --- | --- |
| identity | `GET` | `/api/auth/session` | Read the current principal |
| identity | `POST` | `/api/auth/logout` | Revoke the current session |
| identity | `POST` | `/api/auth/logout-all` | Revoke every user session |
| identity | `DELETE` | `/api/auth/user` | Delete the current auth user |
| email | `POST` | `/api/auth/email/request` | Send a sign-in link |
| email | `POST` | `/api/auth/email/verify` | Exchange a code for a session |
| passkey | `POST` | `/api/auth/passkeys/registration/options` | Begin registration |
| passkey | `POST` | `/api/auth/passkeys/registration/verify` | Finish registration |
| passkey | `POST` | `/api/auth/passkeys/login/options` | Begin passkey login |
| passkey | `POST` | `/api/auth/passkeys/login/verify` | Finish passkey login |
| passkey | `POST` | `/api/auth/passkeys/step-up/options` | Begin passkey step-up |
| passkey | `POST` | `/api/auth/passkeys/step-up/verify` | Finish passkey step-up |
| passkey | `GET` | `/api/auth/passkeys` | List the current user's passkeys |
| passkey | `PATCH` | `/api/auth/passkeys/:id` | Rename a passkey |
| passkey | `DELETE` | `/api/auth/passkeys/:id` | Delete a passkey |

Every mutating browser request requires an exact matching `Origin` header.
Authentication responses use `Cache-Control: no-store`.

Typical recoverable responses are:

| Status | Code | Consumer behavior |
| --- | --- | --- |
| `400` | `invalid_email` | Correct the email address |
| `400` | `invalid_or_expired_ceremony` | Restart the passkey operation |
| `401` | `invalid_or_expired_code` | Request another email |
| `401` | `unauthenticated` | Show login |
| `403` | `recent_email_required` | Repeat email authentication |
| `403` | `recent_authentication_required` | Authenticate again |
| `404` | `no_passkeys` | Offer email login |
| `429` | `rate_limited` | Delay retry |
| `503` | `email_unavailable` | Show a temporary delivery failure |

Do not reveal whether an arbitrary email already belongs to a user.

## Verify a copied integration

Regenerate binding types whenever a Worker configuration changes, then run
all checks and dry-run bundles:

```sh
pnpm types
pnpm check
pnpm build
```

The build command bundles all three Workers without deploying them.
`pnpm check` also runs the workerd integration test, which applies the real D1
migration and exercises identity RPC plus HTTP session authentication.
