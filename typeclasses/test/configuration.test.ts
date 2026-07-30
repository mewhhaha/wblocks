import { Applicative } from "@mewhhaha/typeclasses/typeclasses";
import { Invalid } from "@mewhhaha/typeclasses/validation";
import { describe, expect, it } from "vitest";
import {
  parse_https_origin,
  parse_non_empty,
} from "../src/configuration.ts";

describe("configuration validation", () => {
  it("accumulates independent field issues", () => {
    const parsed = Applicative.lift(
      (origin, name) => ({ origin, name }),
      parse_https_origin("PUBLIC_ORIGIN", "http://app.example.com"),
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
            "must be an HTTPS origin, received http://app.example.com",
        },
        {
          field: "RP_NAME",
          message: "must not be empty",
        },
      ]);
  });
});
