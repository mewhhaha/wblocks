import { describe, expect, it } from "vitest";
import { decode_principal_response } from "../src/client-decoding.ts";

describe("decode_principal_response", () => {
  it("returns a trusted principal from a valid response", () => {
    const response = {
      principal: {
        user: {
          id: "user-1",
          email: "ada@example.com",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        session: {
          id: "session-1",
          expiresAt: "2026-02-01T00:00:00.000Z",
          emailVerifiedAt: "2026-01-01T00:00:00.000Z",
          passkeyVerifiedAt: null,
        },
      },
    };

    expect(decode_principal_response(response).value()).toEqual([
      "Right",
      response.principal,
    ]);
  });

  it("rejects an invalid nested session without asserting its type", () => {
    const response = {
      principal: {
        user: {
          id: "user-1",
          email: "ada@example.com",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        session: {
          id: "session-1",
          expiresAt: 42,
          emailVerifiedAt: null,
          passkeyVerifiedAt: null,
        },
      },
    };

    expect(decode_principal_response(response).value()).toEqual([
      "Left",
      [
        "invalid_response",
        "principal.session contains invalid fields",
      ],
    ]);
  });
});
