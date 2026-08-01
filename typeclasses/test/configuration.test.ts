import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import { describe, expect, it } from "vitest";
import {
  parse_application_origin,
  parse_non_empty,
} from "../src/configuration.ts";
import { resolve_allowed_origin } from "../src/http.ts";

describe("configuration validation", () => {
  it("accumulates independent field issues", () => {
    const parsed = Applicative.lift(
      (origin, name) => ({ origin, name }),
      parse_application_origin("PUBLIC_ORIGIN", "http://app.example.com"),
      parse_non_empty("RP_NAME", "  "),
    );

    const outcome = parsed.value();

    if (!Invalid.is(outcome)) {
      throw new Error("expected invalid configuration");
    }

    expect(outcome[1]).toEqual([
      {
        field: "PUBLIC_ORIGIN",
        message:
          "must be an HTTPS origin or http://localhost, received http://app.example.com",
      },
      {
        field: "RP_NAME",
        message: "must not be empty",
      },
    ]);
  });

  it("accepts the port-independent localhost development origin", () => {
    expect(
      parse_application_origin("PUBLIC_ORIGIN", "http://localhost").value(),
    ).toEqual(["valid", ["localhost", "http://localhost"]]);
  });
});

describe("localhost origin policy", () => {
  it("resolves any localhost port selected by Vite", () => {
    expect(resolve_allowed_origin(
      ["localhost", "http://localhost"],
      "http://localhost:5197",
    ).value()).toEqual(["Just", "http://localhost:5197"]);
  });

  it("does not accept a hostname that merely ends in localhost", () => {
    expect(resolve_allowed_origin(
      ["localhost", "http://localhost"],
      "http://attacker.localhost:5197",
    ).value()).toEqual(["Nothing"]);
  });
});
