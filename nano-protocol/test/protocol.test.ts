import { Invalid, Valid } from "@mewhhaha/typeclasses/validation";
import { check, string_arbitrary } from "@mewhhaha/typeclasses/quickcheck";
import { describe, expect, it } from "vitest";
import {
  add_raw_amounts,
  parse_block_hash,
  parse_nano_account,
  parse_positive_raw_amount,
  parse_raw_amount,
  raw_amount_reaches,
} from "../src/index.ts";

const zero_key_account =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";

describe("Nano protocol boundaries", () => {
  it("accepts a checksum-valid Nano account", () => {
    const parsed = parse_nano_account("account", zero_key_account);

    expect(Valid.is(parsed.value())).toBe(true);
  });

  it("normalizes a checksum-valid legacy account", () => {
    const parsed = parse_nano_account(
      "account",
      zero_key_account.replace("nano_", "xrb_"),
    );

    expect(Valid.is(parsed.value())).toBe(true);
    expect(parsed.value()[1]).toBe(zero_key_account);
  });

  it("rejects an account whose checksum changed", () => {
    const parsed = parse_nano_account(
      "account",
      `${zero_key_account.slice(0, -1)}1`,
    );

    expect(Invalid.is(parsed.value())).toBe(true);
  });

  it("accepts the largest Nano raw amount", () => {
    const parsed = parse_raw_amount(
      "amountRaw",
      "340282366920938463463374607431768211455",
    );

    expect(Valid.is(parsed.value())).toBe(true);
  });

  it("rejects zero when a positive raw amount is required", () => {
    const parsed = parse_positive_raw_amount("amountRaw", "0");

    expect(Invalid.is(parsed.value())).toBe(true);
  });

  it("normalizes a block hash to uppercase", () => {
    const parsed = parse_block_hash("blockHash", "a".repeat(64));

    expect(parsed.value()[1]).toBe("A".repeat(64));
  });
});

describe("raw amount arithmetic", () => {
  it("preserves exact integer addition for generated decimal values", () => {
    const report = check({
      arbitrary: string_arbitrary({
        alphabet: "0123456789",
        min_length: 1,
        max_length: 30,
      }),
      seed: 20260801,
      iterations: 300,
      property: (digits) => {
        const canonical = BigInt(digits).toString();
        const total = add_raw_amounts(canonical, canonical);
        return total === (BigInt(canonical) * 2n).toString();
      },
    });

    expect(report.iterations).toBe(300);
  });

  it("recognizes exact and over payments", () => {
    expect(raw_amount_reaches("10", "10")).toBe(true);
    expect(raw_amount_reaches("11", "10")).toBe(true);
    expect(raw_amount_reaches("9", "10")).toBe(false);
  });
});
