import { WorkerEntrypoint } from "cloudflare:workers";
import { Left } from "@mewhhaha/typeclasses/either";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import {
  parse_confirmed_nano_send,
  type PaymentWatchPage,
} from "nano-protocol";
import type {
  CreatePaymentIntentResult,
  GetPaymentIntentResult,
  GetPaymentReceiptResult,
} from "./contracts.ts";
import {
  default_intent_ttl_ms,
  late_payment_watch_ms,
  parse_create_payment_intent,
} from "./domain.ts";
import { run_receipt_program } from "./execution.ts";
import type { ReceiptPolicy } from "./effects.ts";
import {
  create_payment_intent_program,
  get_payment_intent_program,
  get_payment_receipt_program,
  list_payment_watches_program,
  record_confirmed_send_program,
} from "./program.ts";
import { create_receipt_runtime } from "./runtime.ts";

const default_policy: ReceiptPolicy = {
  defaultIntentTtlMs: default_intent_ttl_ms,
  latePaymentWatchMs: late_payment_watch_ms,
};

export class NanoReceiptsWorker extends WorkerEntrypoint<NanoReceiptsEnv> {
  async create_payment_intent(input: unknown): Promise<CreatePaymentIntentResult> {
    const parsed = parse_create_payment_intent(input);
    const request = parsed.value();

    if (Invalid.is(request)) {
      return { status: "invalid_request", issues: request[1] };
    }

    const execution = await execute(
      create_payment_intent_program(request[1]),
      this.env,
    );
    emit_receipt_audit(execution.audit);
    const outcome = execution.outcome;

    if (!Left.is(outcome)) {
      return outcome[1];
    }

    if (outcome[1][0] === "invalid_expiration") {
      return {
        status: "invalid_request",
        issues: [{ field: "expiresAt", message: "must be in the future" }],
      };
    }

    if (outcome[1][0] === "idempotency_conflict") {
      return { status: "idempotency_conflict" };
    }

    if (outcome[1][0] === "destination_account_in_use") {
      return { status: "destination_account_in_use" };
    }

    return unexpected_failure(outcome[1]);
  }

  async get_payment_intent(intentId: string): Promise<GetPaymentIntentResult> {
    const execution = await execute(get_payment_intent_program(intentId), this.env);

    if (Left.is(execution.outcome)) {
      if (execution.outcome[1][0] === "not_found") {
        return { status: "not_found" };
      }

      return unexpected_failure(execution.outcome[1]);
    }

    return { status: "found", intent: execution.outcome[1] };
  }

  async get_payment_receipt(intentId: string): Promise<GetPaymentReceiptResult> {
    const execution = await execute(get_payment_receipt_program(intentId), this.env);

    if (Left.is(execution.outcome)) {
      if (execution.outcome[1][0] === "not_found") {
        return { status: "not_found" };
      }

      return unexpected_failure(execution.outcome[1]);
    }

    return { status: "found", receipt: execution.outcome[1] };
  }

  async list_payment_watches(cursor: string | null): Promise<PaymentWatchPage> {
    const execution = await execute(list_payment_watches_program(cursor), this.env);

    if (Left.is(execution.outcome)) {
      return unexpected_failure(execution.outcome[1]);
    }

    return execution.outcome[1];
  }

  override async queue(batch: MessageBatch<unknown>): Promise<void> {
    for (const message of batch.messages) {
      const parsed = parse_confirmed_nano_send(message.body).value();

      if (Invalid.is(parsed)) {
        console.error(JSON.stringify({
          message: "discarded malformed Nano confirmation",
          messageId: message.id,
          issues: parsed[1],
        }));
        message.ack();
        continue;
      }

      try {
        const execution = await execute(
          record_confirmed_send_program(parsed[1]),
          this.env,
        );
        emit_receipt_audit(execution.audit);

        if (Left.is(execution.outcome)) {
          unexpected_failure(execution.outcome[1]);
        }

        message.ack();
      } catch (error) {
        console.error(JSON.stringify({
          message: "failed to record Nano confirmation",
          messageId: message.id,
          error: error_message(error),
        }));
        message.retry();
      }
    }
  }
}

export default NanoReceiptsWorker;

function execute<result>(
  program: Parameters<typeof run_receipt_program<result>>[0],
  env: NanoReceiptsEnv,
) {
  const repository = create_receipt_runtime(env.NANO_RECEIPTS_DB);
  return run_receipt_program(program, {
    ...repository,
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
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value),
      );
      return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
    },
  }, default_policy);
}

function emit_receipt_audit(events: readonly unknown[]): void {
  for (const event of events) {
    console.log(JSON.stringify(event));
  }
}

function unexpected_failure(failure: readonly [string]): never {
  throw new Error(`unexpected Nano receipt failure ${failure[0]}`);
}

function error_message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
