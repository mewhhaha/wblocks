import { Left } from "@mewhhaha/typeclasses/either";
import type {
  ObserverRuntime,
  ReconciliationStateRuntime,
  WebSocketRuntime,
} from "./capabilities.ts";
import {
  decode_block_observations,
  decode_node_version,
  decode_receivable_sends,
} from "./domain.ts";
import type { ObserverAuditEvent } from "./effects.ts";

export function create_observer_runtime(
  env: NanoObserverEnv,
  durable_object: ReconciliationStateRuntime & WebSocketRuntime,
): ObserverRuntime {
  return {
    async list_receipt_watches(cursor) {
      return env.NANO_RECEIPTS.list_payment_watches(cursor);
    },

    async publish_confirmed_send(send) {
      await env.NANO_CONFIRMATIONS.send(send, { contentType: "json" });
    },

    async get_node_version() {
      const response = await nano_rpc(env, { action: "version" });
      const decoded = decode_node_version(response).value();

      if (Left.is(decoded)) {
        const [, failure] = decoded;
        throw new Error(failure.message);
      }

      const [, version] = decoded;
      return version;
    },

    async get_receivable_sends(accounts) {
      if (accounts.length === 0) {
        return [];
      }

      const response = await nano_rpc(env, {
        action: "accounts_receivable",
        accounts,
        count: "1000",
        source: "true",
        include_only_confirmed: "true",
      });
      const decoded = decode_receivable_sends(response).value();

      if (Left.is(decoded)) {
        const [, failure] = decoded;
        throw new Error(failure.message);
      }

      const [, sends] = decoded;
      return sends;
    },

    async get_block_observations(hashes) {
      if (hashes.length === 0) {
        return new Map();
      }

      const response = await nano_rpc(env, {
        action: "blocks_info",
        hashes,
        json_block: "true",
        include_not_found: "true",
      });
      const decoded = decode_block_observations(response).value();

      if (Left.is(decoded)) {
        const [, failure] = decoded;
        throw new Error(failure.message);
      }

      const [, observations] = decoded;
      return observations;
    },

    load_reconciliation_cursor: durable_object.load_reconciliation_cursor,
    store_reconciliation_cursor: durable_object.store_reconciliation_cursor,
    sync_subscription: durable_object.sync_subscription,
  };
}

async function nano_rpc(
  env: NanoObserverEnv,
  request: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const api_key = await env.NANO_API_KEY.get();
  const response = await fetch(env.NANO_RPC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "nano-api-key": api_key,
    },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new Error(`Nano RPC ${String(request.action)} returned HTTP ${response.status}`);
  }

  return read_bounded_json(response, 4 * 1024 * 1024);
}

async function read_bounded_json(response: Response, limit: number): Promise<unknown> {
  if (response.body === null) {
    throw new Error("Nano RPC response has no body");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;

  while (true) {
    const next = await reader.read();

    if (next.done) {
      break;
    }

    length += next.value.byteLength;

    if (length > limit) {
      await reader.cancel("Nano RPC response exceeded configured limit");
      throw new Error(`Nano RPC response exceeded ${limit} bytes`);
    }

    chunks.push(next.value);
  }

  const body = new Uint8Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder().decode(body);

  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    throw new Error(`Nano RPC returned invalid JSON: ${error_message(error)}`);
  }
}

export function emit_observer_audit(events: readonly ObserverAuditEvent[]): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}

export function error_message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
