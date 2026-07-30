import { describe, expect, it } from "vitest";
import {
  email_route,
  parse_code_request,
  parse_email_request,
} from "../src/http.ts";

describe("email request parsing", () => {
  it("normalizes a valid email at the HTTP boundary", () => {
    const [, email] = parse_email_request({
      email: " Ada@Example.com ",
    }).value();

    expect(email).toBe("ada@example.com");
  });

  it("rejects a malformed authentication code at the HTTP boundary", () => {
    const [result] = parse_code_request({ code: "short" }).value();

    expect(result).toBe("invalid");
  });
});

describe("email_route", () => {
  it("represents an unknown path as an Either failure", () => {
    expect(email_route({ path: "/unknown", method: "POST" }).value()).toEqual([
      "Left",
      ["not_found", "/unknown"],
    ]);
  });
});
