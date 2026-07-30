import { describe, expect, it } from "vitest";
import { identity_route } from "../src/http.ts";

describe("identity_route", () => {
  it("selects the session route for its supported method", () => {
    expect(
      identity_route({
        path: "/api/auth/session",
        method: "GET",
      }).value(),
    ).toEqual(["Right", "current_session"]);
  });

  it("returns the rejected method as a routing failure", () => {
    expect(
      identity_route({
        path: "/api/auth/session",
        method: "POST",
      }).value(),
    ).toEqual(["Left", ["method_not_allowed", "POST"]]);
  });
});
