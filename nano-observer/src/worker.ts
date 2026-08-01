import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { Left } from "@mewhhaha/typeclasses/either";
import type {
  ConfirmedNanoSend,
  NanoNetwork,
} from "nano-protocol";
import type { ObserverHealth } from "./contracts.ts";
import { decode_websocket_confirmation } from "./domain.ts";
import { run_observer_program } from "./execution.ts";
import type { ObserverConfig } from "./effects.ts";
import {
  observer_cycle_program,
  websocket_confirmation_program,
} from "./program.ts";
import {
  create_observer_runtime,
  emit_observer_audit,
  error_message,
} from "./runtime.ts";

const observer_name = "nano-node-observer";
const cycle_interval_ms = 60_000;
const connection_rotation_ms = 10 * 60_000;
const pending_connection_timeout_ms = 30_000;

type ObserverStateRow = {
  reconciliation_cursor: string | null;
  watched_accounts: string;
  last_cycle_at: string | null;
  last_confirmation_at: string | null;
  last_error: string | null;
  node_network: NanoNetwork | null;
};

export default class NanoObserverWorker extends WorkerEntrypoint<NanoObserverEnv> {
  override async scheduled(): Promise<void> {
    await this.env.NANO_NODE_OBSERVER.getByName(observer_name).run_cycle();
  }

  async get_observer_health(): Promise<ObserverHealth> {
    return this.env.NANO_NODE_OBSERVER.getByName(observer_name).get_health();
  }
}

export class NanoNodeObserver extends DurableObject<NanoObserverEnv> {
  private active_socket: WebSocket | null = null;
  private pending_socket: WebSocket | null = null;
  private active_socket_opened_at = 0;
  private pending_socket_opened_at = 0;
  private pending_subscription_id: string | null = null;
  private reconnect_attempts = 0;

  constructor(ctx: DurableObjectState, env: NanoObserverEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS observer_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          reconciliation_cursor TEXT,
          watched_accounts TEXT NOT NULL,
          last_cycle_at TEXT,
          last_confirmation_at TEXT,
          last_error TEXT,
          node_network TEXT
        );
        INSERT OR IGNORE INTO observer_state (singleton, watched_accounts)
        VALUES (1, '[]');
      `);
    });
  }

  async run_cycle(): Promise<void> {
    try {
      const execution = await this.execute(observer_cycle_program());
      emit_observer_audit(execution.audit);

      if (Left.is(execution.outcome)) {
        const [, failure] = execution.outcome;
        throw new Error(observer_failure_message(failure));
      }

      const [, cycle] = execution.outcome;
      this.ctx.storage.sql.exec(
        `UPDATE observer_state
         SET last_cycle_at = ?, last_error = NULL, node_network = ?
         WHERE singleton = 1`,
        new Date().toISOString(),
        cycle.network,
      );
    } catch (error) {
      const message = error_message(error);
      this.ctx.storage.sql.exec(
        "UPDATE observer_state SET last_error = ? WHERE singleton = 1",
        message,
      );
      console.error(JSON.stringify({
        message: "Nano observer cycle failed",
        error: message,
      }));
      throw error;
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + cycle_interval_ms);
    }
  }

  override async alarm(): Promise<void> {
    await this.run_cycle();
  }

  async get_health(): Promise<ObserverHealth> {
    const row = this.state_row();
    const watched_accounts = parse_watched_accounts(row.watched_accounts);
    let status: "healthy" | "degraded" = "healthy";

    if (row.last_error !== null || this.active_socket === null) {
      status = "degraded";
    }

    return {
      status,
      expectedNetwork: this.env.NANO_NETWORK,
      nodeNetwork: row.node_network,
      connected: this.active_socket !== null,
      watchedAccounts: watched_accounts.length,
      lastCycleAt: row.last_cycle_at,
      lastConfirmationAt: row.last_confirmation_at,
      lastError: row.last_error,
    };
  }

  private execute<result>(
    program: Parameters<typeof run_observer_program<result>>[0],
  ) {
    const runtime = create_observer_runtime(this.env, {
      load_reconciliation_cursor: async () => this.state_row().reconciliation_cursor,
      store_reconciliation_cursor: async (cursor) => {
        this.ctx.storage.sql.exec(
          "UPDATE observer_state SET reconciliation_cursor = ? WHERE singleton = 1",
          cursor,
        );
      },
      sync_subscription: async (accounts) => this.sync_subscription(accounts),
    });
    return run_observer_program(program, {
      ...runtime,
      now() {
        return Date.now();
      },
      random_id() {
        return crypto.randomUUID();
      },
      random_bytes(length) {
        return crypto.getRandomValues(new Uint8Array(length));
      },
      async sha256(value) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      },
    }, observer_config(this.env.NANO_NETWORK));
  }

  private async sync_subscription(accounts: readonly string[]): Promise<void> {
    const stored_accounts = parse_watched_accounts(this.state_row().watched_accounts);
    const requires_rotation = Date.now() - this.active_socket_opened_at >= connection_rotation_ms;

    if (this.active_socket !== null && !requires_rotation && same_accounts(stored_accounts, accounts)) {
      return;
    }

    if (this.pending_socket !== null) {
      if (Date.now() - this.pending_socket_opened_at < pending_connection_timeout_ms) {
        return;
      }

      this.pending_socket.close(1013, "subscription acknowledgement timed out");
      this.pending_socket = null;
      this.pending_socket_opened_at = 0;
      this.pending_subscription_id = null;
    }

    const api_key = await this.env.NANO_API_KEY.get();
    const response = await fetch(websocket_fetch_url(this.env.NANO_WEBSOCKET_URL), {
      headers: {
        Upgrade: "websocket",
        "nano-api-key": api_key,
      },
    });
    const socket = response.webSocket;

    if (socket === null) {
      throw new Error(`Nano WebSocket upgrade returned HTTP ${response.status}`);
    }

    socket.accept();
    const subscription_id = crypto.randomUUID();
    this.pending_socket = socket;
    this.pending_socket_opened_at = Date.now();
    this.pending_subscription_id = subscription_id;
    this.attach_socket(socket, accounts);
    socket.send(JSON.stringify({
      action: "subscribe",
      topic: "confirmation",
      ack: true,
      id: subscription_id,
      options: {
        accounts,
        include_block: "true",
        include_sideband_info: "true",
      },
    }));
  }

  private attach_socket(socket: WebSocket, accounts: readonly string[]): void {
    socket.addEventListener("message", (event) => {
      this.ctx.waitUntil(
        this.receive_socket_message(socket, accounts, event).catch(async (error) => {
          if (!this.clear_socket(socket)) {
            return;
          }

          const message = error_message(error);
          this.ctx.storage.sql.exec(
            "UPDATE observer_state SET last_error = ? WHERE singleton = 1",
            message,
          );
          console.error(JSON.stringify({
            message: "Nano observer WebSocket message failed",
            error: message,
          }));
          socket.close(1011, "message handling failed");
          this.reconnect_attempts += 1;
          await this.ctx.storage.setAlarm(
            Date.now() + reconnect_delay_ms(this.reconnect_attempts),
          );
        }),
      );
    });
    socket.addEventListener("close", () => {
      if (!this.clear_socket(socket)) {
        return;
      }

      this.reconnect_attempts += 1;
      this.ctx.waitUntil(this.ctx.storage.setAlarm(
        Date.now() + reconnect_delay_ms(this.reconnect_attempts),
      ));
    });
    socket.addEventListener("error", () => {
      if (!this.clear_socket(socket)) {
        return;
      }

      this.reconnect_attempts += 1;
      this.ctx.waitUntil(this.ctx.storage.setAlarm(
        Date.now() + reconnect_delay_ms(this.reconnect_attempts),
      ));
    });
  }

  private async receive_socket_message(
    socket: WebSocket,
    accounts: readonly string[],
    event: MessageEvent,
  ): Promise<void> {
    if (typeof event.data !== "string") {
      return;
    }

    let message: unknown;

    try {
      message = JSON.parse(event.data);
    } catch (error) {
      throw new Error(`Nano WebSocket returned invalid JSON: ${error_message(error)}`);
    }

    if (is_subscription_ack(message, this.pending_subscription_id)) {
      const previous = this.active_socket;
      this.active_socket = socket;
      this.pending_socket = null;
      this.pending_socket_opened_at = 0;
      this.pending_subscription_id = null;
      this.active_socket_opened_at = Date.now();
      this.reconnect_attempts = 0;
      this.ctx.storage.sql.exec(
        "UPDATE observer_state SET watched_accounts = ? WHERE singleton = 1",
        JSON.stringify(accounts),
      );

      if (previous !== null && previous !== socket) {
        previous.close(1000, "subscription rotated");
      }
      return;
    }

    const decoded = decode_websocket_confirmation(
      message,
      new Date().toISOString(),
    ).value();

    if (Left.is(decoded)) {
      const [, failure] = decoded;
      throw new Error(failure.message);
    }

    const [, confirmation] = decoded;

    if (confirmation === null) {
      return;
    }

    await this.record_websocket_confirmation(confirmation);
  }

  private async record_websocket_confirmation(send: ConfirmedNanoSend): Promise<void> {
    const execution = await this.execute(websocket_confirmation_program(send));
    emit_observer_audit(execution.audit);

    if (Left.is(execution.outcome)) {
      const [, failure] = execution.outcome;
      throw new Error(observer_failure_message(failure));
    }

    this.ctx.storage.sql.exec(
      "UPDATE observer_state SET last_confirmation_at = ? WHERE singleton = 1",
      new Date().toISOString(),
    );
  }

  private clear_socket(socket: WebSocket): boolean {
    let cleared = false;

    if (this.active_socket === socket) {
      this.active_socket = null;
      this.active_socket_opened_at = 0;
      cleared = true;
    }

    if (this.pending_socket === socket) {
      this.pending_socket = null;
      this.pending_socket_opened_at = 0;
      this.pending_subscription_id = null;
      cleared = true;
    }

    return cleared;
  }

  private state_row(): ObserverStateRow {
    const row = this.ctx.storage.sql.exec<ObserverStateRow>(
      `SELECT reconciliation_cursor, watched_accounts, last_cycle_at,
              last_confirmation_at, last_error, node_network
       FROM observer_state WHERE singleton = 1`,
    ).one();
    return row;
  }
}

function observer_config(network: string): ObserverConfig {
  if (network !== "live" && network !== "beta" && network !== "test") {
    throw new Error(`NANO_NETWORK must be live, beta, or test; received ${network}`);
  }

  return { expectedNetwork: network };
}

function websocket_fetch_url(value: string): string {
  const url = new URL(value);

  if (url.protocol === "wss:") {
    url.protocol = "https:";
  } else if (url.protocol === "ws:") {
    url.protocol = "http:";
  }

  return url.toString();
}

function is_subscription_ack(value: unknown, expected_id: string | null): boolean {
  if (expected_id === null || typeof value !== "object" || value === null) {
    return false;
  }

  return "ack" in value
    && value.ack === "subscribe"
    && "id" in value
    && value.id === expected_id;
}

function parse_watched_accounts(value: string): readonly string[] {
  const parsed: unknown = JSON.parse(value);

  if (!Array.isArray(parsed) || !parsed.every((account) => typeof account === "string")) {
    throw new Error("observer_state watched_accounts is malformed");
  }

  return parsed;
}

function same_accounts(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((account, index) => account === right[index]);
}

function reconnect_delay_ms(attempts: number): number {
  const delay = 5_000 * (2 ** Math.min(attempts - 1, 4));

  if (delay > cycle_interval_ms) {
    return cycle_interval_ms;
  }

  return delay;
}

function observer_failure_message(failure: readonly [string, ...unknown[]]): string {
  return `Nano observer failed with ${failure.map(String).join(" ")}`;
}
