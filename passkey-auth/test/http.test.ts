import { describe, expect, it } from "vitest";
import {
  parse_registration_verification,
  passkey_route,
} from "../src/http.ts";

describe("passkey request parsing", () => {
  it("accumulates independent registration field issues", () => {
    const parsed = parse_registration_verification({
      ceremonyId: "",
      name: "",
      response: {},
    }).value();

    expect(parsed[0]).toBe("invalid");

    if (parsed[0] === "invalid") {
      expect(parsed[1].map((issue) => issue.field)).toEqual([
        "ceremonyId",
        "name",
        "response",
      ]);
    }
  });
});

describe("passkey_route", () => {
  it("selects a credential deletion route with its decoded id", () => {
    expect(
      passkey_route({
        path: "/api/auth/passkeys/credential-1",
        method: "DELETE",
      }).value(),
    ).toEqual(["Right", ["delete", "credential-1"]]);
  });

  it("rejects a malformed encoded credential id as an unknown route", () => {
    expect(
      passkey_route({
        path: "/api/auth/passkeys/%",
        method: "DELETE",
      }).value(),
    ).toEqual([
      "Left",
      ["not_found", "/api/auth/passkeys/%"],
    ]);
  });
});
