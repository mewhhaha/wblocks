import { blake2b } from "@noble/hashes/blake2.js";
import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import {
  Invalid,
  type ValidationValue,
} from "@mewhhaha/typeclasses/validation";
import { FieldValidation, type FieldIssue } from "typeclasses/validation";

const nano_alphabet = "13456789abcdefghijkmnopqrstuwxyz";
const maximum_raw_amount = (1n << 128n) - 1n;

export type NanoNetwork = "live" | "beta" | "test";

export type ConfirmedNanoSend = {
  readonly version: 1;
  readonly blockHash: string;
  readonly sourceAccount: string;
  readonly destinationAccount: string;
  readonly amountRaw: string;
  readonly nodeObservedAt: string | null;
  readonly observerObservedAt: string;
};

export type PaymentWatch = {
  readonly intentId: string;
  readonly destinationAccount: string;
  readonly expiresAt: string;
  readonly watchUntil: string;
};

export type PaymentWatchPage = {
  readonly watches: readonly PaymentWatch[];
  readonly cursor: string | null;
};

export function parse_nano_account(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([{ field, message: "must be a string" }]);
  }

  const normalized = normalize_nano_prefix(value);

  if (normalized.length !== 65) {
    return FieldValidation.Invalid([{
      field,
      message: "must be a 65-character Nano account",
    }]);
  }

  const encoded_key = normalized.slice(5, 57);
  const encoded_checksum = normalized.slice(57);

  if (!has_only_nano_characters(encoded_key + encoded_checksum)) {
    return FieldValidation.Invalid([{
      field,
      message: "contains characters outside the Nano base32 alphabet",
    }]);
  }

  const public_key = decode_nano_base32(encoded_key, 32);

  if (public_key === null) {
    return FieldValidation.Invalid([{
      field,
      message: "contains a malformed public key",
    }]);
  }

  const expected_checksum = encode_nano_base32(
    Uint8Array.from(blake2b(public_key, { dkLen: 5 })).reverse(),
  );

  if (encoded_checksum !== expected_checksum) {
    return FieldValidation.Invalid([{
      field,
      message: "has an invalid Nano checksum",
    }]);
  }

  return FieldValidation.Valid(normalized);
}

export function parse_raw_amount(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([{ field, message: "must be a string" }]);
  }

  if (!/^(0|[1-9][0-9]*)$/u.test(value)) {
    return FieldValidation.Invalid([{
      field,
      message: "must be a canonical unsigned decimal integer",
    }]);
  }

  const amount = BigInt(value);

  if (amount > maximum_raw_amount) {
    return FieldValidation.Invalid([{
      field,
      message: `must not exceed ${maximum_raw_amount.toString()} raw`,
    }]);
  }

  return FieldValidation.Valid(value);
}

export function parse_positive_raw_amount(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  const parsed = parse_raw_amount(field, value);
  const outcome = parsed.value();

  if (Invalid.is(outcome)) {
    return parsed;
  }

  const [, amount] = outcome;

  if (amount === "0") {
    return FieldValidation.Invalid([{
      field,
      message: "must be greater than zero",
    }]);
  }

  return parsed;
}

export function parse_block_hash(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string") {
    return FieldValidation.Invalid([{ field, message: "must be a string" }]);
  }

  if (!/^[0-9a-fA-F]{64}$/u.test(value)) {
    return FieldValidation.Invalid([{
      field,
      message: "must be a 64-character hexadecimal block hash",
    }]);
  }

  return FieldValidation.Valid(value.toUpperCase());
}

export function add_raw_amounts(left: string, right: string): string {
  return (BigInt(left) + BigInt(right)).toString();
}

export function raw_amount_reaches(total: string, expected: string): boolean {
  return BigInt(total) >= BigInt(expected);
}

export function parse_confirmed_nano_send(
  input: unknown,
): ValidationValue<readonly FieldIssue[], ConfirmedNanoSend> {
  if (!is_record(input)) {
    return FieldValidation.Invalid([{
      field: "message",
      message: "must be an object",
    }]);
  }

  return Applicative.lift(
    (version, blockHash, sourceAccount, destinationAccount, amountRaw, nodeObservedAt, observerObservedAt) => ({
      version,
      blockHash,
      sourceAccount,
      destinationAccount,
      amountRaw,
      nodeObservedAt,
      observerObservedAt,
    }),
    parse_version(input.version),
    parse_block_hash("blockHash", input.blockHash),
    parse_nano_account("sourceAccount", input.sourceAccount),
    parse_nano_account("destinationAccount", input.destinationAccount),
    parse_positive_raw_amount("amountRaw", input.amountRaw),
    parse_nullable_timestamp("nodeObservedAt", input.nodeObservedAt),
    parse_timestamp("observerObservedAt", input.observerObservedAt),
  );
}

function normalize_nano_prefix(value: string): string {
  if (value.startsWith("xrb_")) {
    return `nano_${value.slice(4)}`;
  }

  return value;
}

function has_only_nano_characters(value: string): boolean {
  for (const character of value) {
    if (!nano_alphabet.includes(character)) {
      return false;
    }
  }

  return true;
}

function decode_nano_base32(value: string, byte_length: number): Uint8Array | null {
  let accumulator = 0n;

  for (const character of value) {
    const index = nano_alphabet.indexOf(character);

    if (index < 0) {
      return null;
    }

    accumulator = (accumulator << 5n) | BigInt(index);
  }

  const meaningful_bits = BigInt(byte_length * 8);
  const encoded_bits = BigInt(value.length * 5);

  if ((accumulator >> meaningful_bits) !== 0n) {
    return null;
  }

  const bytes = new Uint8Array(byte_length);

  for (let index = byte_length - 1; index >= 0; index -= 1) {
    bytes[index] = Number(accumulator & 0xffn);
    accumulator >>= 8n;
  }

  if (encoded_bits < meaningful_bits) {
    return null;
  }

  return bytes;
}

function encode_nano_base32(bytes: Uint8Array): string {
  let accumulator = 0n;

  for (const byte of bytes) {
    accumulator = (accumulator << 8n) | BigInt(byte);
  }

  const character_count = Math.ceil((bytes.length * 8) / 5);
  let encoded = "";

  for (let index = 0; index < character_count; index += 1) {
    const shift = BigInt((character_count - index - 1) * 5);
    const alphabet_index = Number((accumulator >> shift) & 31n);
    encoded += nano_alphabet[alphabet_index];
  }

  return encoded;
}

function parse_version(
  value: unknown,
): ValidationValue<readonly FieldIssue[], 1> {
  if (value !== 1) {
    return FieldValidation.Invalid([{
      field: "version",
      message: "must be 1",
    }]);
  }

  return FieldValidation.Valid(1);
}

function parse_nullable_timestamp(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string | null> {
  if (value === null) {
    return FieldValidation.Valid(null);
  }

  return parse_timestamp(field, value);
}

function parse_timestamp(
  field: string,
  value: unknown,
): ValidationValue<readonly FieldIssue[], string> {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    return FieldValidation.Invalid([{
      field,
      message: "must be an ISO 8601 timestamp",
    }]);
  }

  return FieldValidation.Valid(new Date(Date.parse(value)).toISOString());
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
