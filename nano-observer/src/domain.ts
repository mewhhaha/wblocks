import { Left, Right, type EitherValue } from "@mewhhaha/typeclasses/either";
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { Valid } from "@mewhhaha/typeclasses/validation";
import {
  parse_block_hash,
  parse_confirmed_nano_send,
  parse_nano_account,
  parse_positive_raw_amount,
  type ConfirmedNanoSend,
  type NanoNetwork,
} from "nano-protocol";
import type { ValidationValue } from "@mewhhaha/typeclasses/validation";
import { FieldValidation, type FieldIssue } from "typeclasses/validation";

export type NanoNodeVersion = {
  readonly network: NanoNetwork;
  readonly majorVersion: number;
};

export type ReceivableSend = {
  readonly blockHash: string;
  readonly sourceAccount: string;
  readonly destinationAccount: string;
  readonly amountRaw: string;
};

export type BlockObservation = {
  readonly blockHash: string;
  readonly confirmed: boolean;
  readonly subtype: string;
  readonly localTimestamp: string | null;
};

export type NanoNodeFailure = {
  readonly code: "invalid_node_response";
  readonly message: string;
};

export function decode_node_version(value: unknown): EitherValue<NanoNodeFailure, NanoNodeVersion> {
  if (!is_record(value)) {
    return Left({ code: "invalid_node_response", message: "version response must be an object" });
  }

  if (value.network !== "live" && value.network !== "beta" && value.network !== "test") {
    return Left({ code: "invalid_node_response", message: `version response has unsupported network ${String(value.network)}` });
  }

  if (typeof value.node_vendor !== "string") {
    return Left({ code: "invalid_node_response", message: "version response has no node_vendor" });
  }

  const match = /Nano\s+(\d+)/u.exec(value.node_vendor);

  if (match === null || match[1] === undefined) {
    return Left({ code: "invalid_node_response", message: `cannot read node version from ${value.node_vendor}` });
  }

  return Right({ network: value.network, majorVersion: Number(match[1]) });
}

export function decode_receivable_sends(value: unknown): EitherValue<NanoNodeFailure, readonly ReceivableSend[]> {
  if (!is_record(value) || !is_record(value.blocks)) {
    return Left({ code: "invalid_node_response", message: "accounts_receivable response has no blocks object" });
  }

  const sends: ReceivableSend[] = [];
  const issues: FieldIssue[] = [];

  for (const [destinationAccount, account_blocks] of Object.entries(value.blocks)) {
    if (!is_record(account_blocks)) {
      issues.push({
        field: `blocks.${destinationAccount}`,
        message: "must be an object",
      });
      continue;
    }

    if (Object.keys(account_blocks).length === 0) {
      collect_issues(
        parse_nano_account(`blocks.${destinationAccount}`, destinationAccount),
        issues,
      );
    }

    for (const [blockHash, block] of Object.entries(account_blocks)) {
      let fields: Record<string, unknown> = {};

      if (is_record(block)) {
        fields = block;
      }

      const parsed = Applicative.lift(
        (normalizedHash, sourceAccount, normalizedDestination, amountRaw): ReceivableSend => ({
          blockHash: normalizedHash,
          sourceAccount,
          destinationAccount: normalizedDestination,
          amountRaw,
        }),
        parse_block_hash(`blocks.${destinationAccount}.${blockHash}.hash`, blockHash),
        parse_nano_account(`blocks.${destinationAccount}.${blockHash}.source`, fields.source),
        parse_nano_account(`blocks.${destinationAccount}`, destinationAccount),
        parse_positive_raw_amount(`blocks.${destinationAccount}.${blockHash}.amount`, fields.amount),
      ).value();

      if (!Valid.is(parsed)) {
        issues.push(...parsed[1]);
        continue;
      }

      sends.push(parsed[1]);
    }
  }

  if (issues.length > 0) {
    return invalid_node_response(issues);
  }

  return Right(sends);
}

export function decode_block_observations(value: unknown): EitherValue<NanoNodeFailure, ReadonlyMap<string, BlockObservation>> {
  if (!is_record(value) || !is_record(value.blocks)) {
    return Left({ code: "invalid_node_response", message: "blocks_info response has no blocks object" });
  }

  const observations = new Map<string, BlockObservation>();
  const issues: FieldIssue[] = [];

  for (const [blockHash, block] of Object.entries(value.blocks)) {
    let fields: Record<string, unknown> = {};

    if (is_record(block)) {
      fields = block;
    }

    const parsed = Applicative.lift(
      (normalizedHash, confirmed, subtype, localTimestamp): BlockObservation => ({
        blockHash: normalizedHash,
        confirmed,
        subtype,
        localTimestamp,
      }),
      parse_block_hash(`blocks.${blockHash}.hash`, blockHash),
      parse_confirmation_status(`blocks.${blockHash}.confirmed`, fields.confirmed),
      parse_block_subtype(`blocks.${blockHash}.subtype`, fields.subtype),
      parse_local_timestamp(`blocks.${blockHash}.local_timestamp`, fields.local_timestamp),
    ).value();

    if (!Valid.is(parsed)) {
      const [, block_issues] = parsed;
      issues.push(...block_issues);
      continue;
    }

    const [, observation] = parsed;
    observations.set(observation.blockHash, observation);
  }

  if (issues.length > 0) {
    return invalid_node_response(issues);
  }

  return Right(observations);
}

export function confirmed_send_from_reconciliation(
  send: ReceivableSend,
  observation: BlockObservation,
  observerObservedAt: string,
): EitherValue<NanoNodeFailure, ConfirmedNanoSend> {
  if (!observation.confirmed || observation.subtype !== "send") {
    return Left({
      code: "invalid_node_response",
      message: `receivable block ${send.blockHash} is not a confirmed send`,
    });
  }

  return decode_confirmed_send({
    version: 1,
    blockHash: send.blockHash,
    sourceAccount: send.sourceAccount,
    destinationAccount: send.destinationAccount,
    amountRaw: send.amountRaw,
    nodeObservedAt: observation.localTimestamp,
    observerObservedAt,
  });
}

export function decode_websocket_confirmation(
  value: unknown,
  observerObservedAt: string,
): EitherValue<NanoNodeFailure, ConfirmedNanoSend | null> {
  if (!is_record(value) || value.topic !== "confirmation" || !is_record(value.message)) {
    return Right(null);
  }

  const message = value.message;

  if (!is_record(message.block) || message.block.subtype !== "send") {
    return Right(null);
  }

  let local_timestamp: string | null = null;

  if (is_record(message.sideband) && typeof message.sideband.local_timestamp === "string") {
    const milliseconds = Number(message.sideband.local_timestamp) * 1_000;

    if (message.sideband.local_timestamp !== "0" && Number.isFinite(milliseconds)) {
      local_timestamp = new Date(milliseconds).toISOString();
    }
  }

  return decode_confirmed_send({
    version: 1,
    blockHash: message.hash,
    sourceAccount: message.account,
    destinationAccount: message.block.link_as_account,
    amountRaw: message.amount,
    nodeObservedAt: local_timestamp,
    observerObservedAt,
  });
}

function decode_confirmed_send(value: unknown): EitherValue<NanoNodeFailure, ConfirmedNanoSend> {
  const validation = parse_confirmed_nano_send(value).value();

  if (!Valid.is(validation)) {
    const [, issues] = validation;
    return Left({
      code: "invalid_node_response",
      message: issues.map((issue) => `${issue.field}: ${issue.message}`).join(", "),
    });
  }

  const [, send] = validation;
  return Right(send);
}

function parse_confirmation_status(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], boolean> {
  if (value === "true") {
    return FieldValidation.Valid(true);
  }

  if (value === "false") {
    return FieldValidation.Valid(false);
  }

  return FieldValidation.Invalid([{
    field,
    message: "must be true or false",
  }]);
}

function parse_block_subtype(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value === "string" && value.length > 0) {
    return FieldValidation.Valid(value);
  }

  return FieldValidation.Invalid([{
    field,
    message: "must be a non-empty string",
  }]);
}

function parse_local_timestamp(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string | null> {
  if (value === "0") {
    return FieldValidation.Valid(null);
  }

  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value)) {
    return FieldValidation.Invalid([{
      field,
      message: "must be Unix time in seconds",
    }]);
  }

  const milliseconds = Number(value) * 1_000;

  if (!Number.isFinite(milliseconds)) {
    return FieldValidation.Invalid([{
      field,
      message: "must fit within the JavaScript date range",
    }]);
  }

  try {
    return FieldValidation.Valid(new Date(milliseconds).toISOString());
  } catch {
    return FieldValidation.Invalid([{
      field,
      message: "must fit within the JavaScript date range",
    }]);
  }
}

function collect_issues(
  validation: ValidationValue<readonly FieldIssue[], unknown>,
  issues: FieldIssue[],
): void {
  const outcome = validation.value();

  if (!Valid.is(outcome)) {
    const [, validation_issues] = outcome;
    issues.push(...validation_issues);
  }
}

function invalid_node_response(
  issues: readonly FieldIssue[],
): EitherValue<NanoNodeFailure, never> {
  return Left({
    code: "invalid_node_response",
    message: issues.map((issue) => `${issue.field}: ${issue.message}`).join(", "),
  });
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
