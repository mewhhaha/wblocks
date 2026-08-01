import { describe, expect, it } from "vitest";
import { is_recent, parse_email, RECENT_AUTHENTICATION_MS } from "../src/domain.ts";

describe("parse_email", () => {
  it("preserves the local part and normalizes the domain", () => {
    expect(parse_email("  Ada@Example.COM ").value()).toEqual([
      "valid",
      "Ada@example.com",
    ]);
  });

  it("rejects an address containing more than one at sign", () => {
    const [result] = parse_email("ada@team@example.com").value();

    expect(result).toBe("invalid");
  });

  it("rejects an address without a dotted domain", () => {
    const [result] = parse_email("ada@localhost").value();

    expect(result).toBe("invalid");
  });
});

describe("is_recent", () => {
  it("accepts authentication at the recency boundary", () => {
    expect(is_recent(1_000, 1_000 + RECENT_AUTHENTICATION_MS)).toBe(true);
  });

  it("rejects authentication older than the recency boundary", () => {
    expect(is_recent(1_000, 1_001 + RECENT_AUTHENTICATION_MS)).toBe(false);
  });
});
