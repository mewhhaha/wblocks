# Nano payment receipts for Cloudflare Workers

`@blocks/nano-receipts` and `@blocks/nano-observer` turn confirmed Nano sends
into application payment receipts. They are private Worker building blocks: an
application calls the receipt Worker over RPC, while the observer talks to a
Nano node and delivers normalized confirmations through Cloudflare Queues.

They are watch-only. They never accept a seed or private key, create receive
blocks, move funds, convert fiat prices, or expose a public payment endpoint.

```text
Application Worker ── RPC ──> nano-receipts ──> D1
                                  ▲
                                  │ confirmed-send Queue + DLQ
                                  │
Cron ──> nano-observer Durable Object ──> Nano RPC + WebSocket
```

The split is deliberate:

- `nano-receipts` owns payment intent idempotency, address non-reuse, exact
  raw-unit aggregation, expiration, late-payment classification, and receipts.
- `nano-observer` owns one authenticated upstream connection, account
  subscriptions, reconnects, network/version checks, and RPC reconciliation.
- `nano-protocol` is the shared unscoped package for Nano account checksums,
  block hashes, raw amounts, and the versioned Queue contract.

All workflows are `@mewhhaha/typeclasses` `Program` values. D1, Worker RPC,
Queues, Nano RPC, WebSockets, clocks, and randomness are explicit effects and
are interpreted only at Worker, Durable Object, or test boundaries.

## Requirements

- A Nano node version 28 or newer.
- Authenticated HTTPS access to its RPC endpoint.
- An authenticated WebSocket endpoint. Nano node-native WSS is deprecated;
  put a TLS reverse proxy in front of the node when needed.
- A source of unique destination accounts. The blocks validate and reserve
  accounts, but do not derive accounts or hold their private keys.
- Cloudflare D1, Queues, Durable Objects, Cron Triggers, and Secrets Store.

Use `live`, `beta`, or `test` consistently. The observer asks the node for its
network before subscribing or publishing any confirmation.

## 1. Copy the packages

Copy these workspace packages together:

```text
nano-protocol
nano-receipts
nano-observer
typeclasses
```

Keep the pinned dependencies, including `@mewhhaha/typeclasses` 0.8.0 and
`@noble/hashes` 2.2.0. Then run `pnpm install`.

## 2. Create Cloudflare resources

Create the database, confirmation queue, and dead-letter queue:

```sh
pnpm exec wrangler d1 create blocks-nano-receipts
pnpm exec wrangler queues create blocks-nano-confirmed-sends
pnpm exec wrangler queues create blocks-nano-confirmed-sends-dlq
pnpm exec wrangler secrets-store store create blocks-nano
```

Put the Nano API key into the created store using Wrangler's interactive
prompt. Do not place it in `wrangler.jsonc` or source control:

```sh
pnpm exec wrangler secrets-store secret put STORE_ID nano-api-key
```

Replace the placeholder D1 and Secrets Store IDs in the two configurations.
Set these non-secret observer variables:

```jsonc
{
  "vars": {
    "NANO_RPC_URL": "https://node.example.com/rpc",
    "NANO_WEBSOCKET_URL": "wss://node.example.com/websocket",
    "NANO_NETWORK": "live"
  }
}
```

Apply the receipt schema:

```sh
pnpm exec wrangler d1 migrations apply blocks-nano-receipts \
  --remote --config nano-receipts/wrangler.jsonc
```

The Queue consumer is configured with concurrency one, bounded retries, and a
DLQ. Delivery remains at-least-once; the receipt Worker deduplicates by Nano
block hash before changing a payment total.

## 3. Deploy the private Workers

Deploy the D1 owner first, then the observer:

```sh
pnpm exec wrangler deploy --config nano-receipts/wrangler.jsonc
pnpm exec wrangler deploy --config nano-observer/wrangler.jsonc
```

Both configurations set `workers_dev` to false and define no routes. Call them
through service bindings rather than public HTTP.

Generate a consumer's binding types with both the consumer and provider
configurations so Wrangler derives the RPC methods without casts:

```sh
pnpm exec wrangler types \
  --config application/wrangler.jsonc \
  --config nano-receipts/wrangler.jsonc \
  --env-interface ApplicationEnv application/worker-configuration.d.ts
```

The application binding is:

```jsonc
{
  "services": [
    {
      "binding": "NANO_RECEIPTS",
      "service": "blocks-nano-receipts",
      "entrypoint": "NanoReceiptsWorker"
    }
  ]
}
```

## 4. Create and display a payment intent

Generate or allocate a checksum-valid destination account that has never been
used for another intent, then call the private RPC method:

```ts
const result = await env.NANO_RECEIPTS.create_payment_intent({
  idempotencyKey: checkout.id,
  externalReference: order.id,
  destinationAccount: checkout.nanoAccount,
  expectedAmountRaw: order.nanoAmountRaw,
});

if (result.status === "created" || result.status === "existing") {
  return Response.json(result.intent);
}

return Response.json(result, { status: 409 });
```

`expectedAmountRaw` is a canonical unsigned decimal string, not a JavaScript
number and not a decimal NANO amount. Convert display amounts to raw before the
call and keep all accounting in integer strings or `BigInt`.

The default expiration is 15 minutes. Supply an ISO 8601 `expiresAt` to choose
a later product-specific deadline. The same idempotency key with the same
request returns the original intent; changed parameters return
`idempotency_conflict`. A destination used by any earlier intent returns
`destination_account_in_use` and is never recycled.

## 5. Poll payment state and retrieve the receipt

Use the intent ID returned at creation:

```ts
const payment = await env.NANO_RECEIPTS.get_payment_intent(intentId);

if (payment.status === "found") {
  render_payment_status(payment.intent.status);
}
```

Statuses are:

- `pending`: confirmed sends have not reached the expected raw amount.
- `expired`: the deadline passed before enough confirmed value arrived.
- `paid`: confirmed sends reached the expected amount before expiration.
- `paid_late`: confirmed sends reached it at or after expiration.

Partial sends accumulate. Overpayments are preserved rather than truncated.
After payment, retrieve the immutable evidence assembled from D1:

```ts
const result = await env.NANO_RECEIPTS.get_payment_receipt(intentId);

if (result.status === "found") {
  await fulfill_order_once(result.receipt.id, result.receipt);
}
```

The receipt contains every contributing block hash, source account, raw
amount, and observed timestamp. `receipt.id` is stable, but this block does not
cryptographically sign the receipt. Make fulfillment idempotent on that ID.

## Timing and finality

A confirmed Nano send is irreversible and receivable by the destination
account; creating the destination account's receive block is a separate wallet
operation outside these blocks.

Nano has no consensus timestamp. Classification uses the connected node's
local block timestamp when it is available and the observer's first-seen time
otherwise. Expired accounts remain watched for seven days so delayed sends can
be classified as `paid_late` rather than silently disappearing.

WebSocket confirmation delivery can be duplicated or missed. The observer
therefore refreshes the account subscription and calls confirmed-only
`accounts_receivable` every minute in batches of 100, with at most 1,000 sends
published per cycle. Its reconciliation cursor is persisted in Durable Object
storage. The receipt Worker is the final idempotency boundary.

## Operations

The observer exposes one private health RPC:

```ts
const health = await env.NANO_OBSERVER.get_observer_health();
```

Alert when it is `degraded`, when `lastCycleAt` stops advancing, when
`lastError` is present, or when the confirmation DLQ receives a message. Worker
Logs and traces are enabled in both configurations.

The singleton Durable Object is the coordination atom for one upstream Nano
node connection. If different tenants or networks use different nodes, deploy
one observer Worker per node/network instead of routing unrelated traffic
through the same object.
