import { Left, Right } from "@mewhhaha/typeclasses/either";
import { describe, expect, it } from "vitest";
import type { Principal } from "@blocks/identity/contracts";
import type { Passkey } from "@blocks/passkey-auth/client";
import {
  create_auth_service,
  parse_email_callback,
  type AuthDependencies,
} from "../src/auth.ts";

const principal: Principal = {
  user: {
    id: "user-1",
    email: "reader@example.com",
    createdAt: "2026-07-31T10:00:00.000Z",
    updatedAt: "2026-07-31T10:00:00.000Z",
  },
  session: {
    id: "session-1",
    expiresAt: "2026-08-30T10:00:00.000Z",
    emailVerifiedAt: "2026-07-31T10:00:00.000Z",
    passkeyVerifiedAt: null,
  },
};

const passkey: Passkey = {
  id: "passkey-1",
  name: "Laptop",
  transports: ["internal"],
  deviceType: "multiDevice",
  backedUp: true,
  createdAt: "2026-07-31T10:00:00.000Z",
  lastUsedAt: null,
};

describe("email callback parsing", () => {
  it("extracts a base64url code from the callback fragment", () => {
    const code = "a".repeat(43);

    expect(parse_email_callback(`#code=${code}`)).toEqual(
      Right(code),
    );
  });

  it("rejects a callback without a code", () => {
    expect(parse_email_callback("")).toEqual(Left(["missing_code"]));
  });

  it("rejects a malformed code before calling the worker", () => {
    expect(parse_email_callback("#code=not-a-token")).toEqual(
      Left(["invalid_code", "not-a-token"]),
    );
  });
});

describe("authentication service", () => {
  it("restores the principal and enrolled passkeys as one snapshot", async () => {
    const dependencies = dependencies_with_session(principal, [passkey]);
    const service = create_auth_service(dependencies);

    await expect(service.restore_session().run()).resolves.toEqual({
      principal,
      passkeys: [passkey],
    });
  });

  it("does not list passkeys when no session exists", async () => {
    let listed = false;
    const dependencies = dependencies_with_session(null, []);
    dependencies.passkeys.list = () => {
      listed = true;
      return Promise.resolve([]);
    };
    const service = create_auth_service(dependencies);

    await expect(service.restore_session().run()).resolves.toBeNull();
    expect(listed).toBe(false);
  });

  it("refreshes passkeys after email verification", async () => {
    const dependencies = dependencies_with_session(null, [passkey]);
    dependencies.email.verify_email_code = () => Promise.resolve(principal);
    const service = create_auth_service(dependencies);

    await expect(service.verify_email_code("a".repeat(43)).run()).resolves
      .toEqual({ principal, passkeys: [passkey] });
  });
});

function dependencies_with_session(
  session: Principal | null,
  passkeys: readonly Passkey[],
): AuthDependencies {
  return {
    identity: {
      get_session: () => Promise.resolve(session),
      logout: () => Promise.resolve(),
      logout_all: () => Promise.resolve(),
      delete_current_user: () => Promise.resolve(),
    },
    email: {
      request_email_link: () => Promise.resolve(),
      verify_email_code: () => Promise.reject(
        new Error("verify_email_code was not configured for this test"),
      ),
    },
    passkeys: {
      register: () => Promise.resolve(principal),
      login: () => Promise.resolve(principal),
      step_up: () => Promise.resolve(principal),
      list: () => Promise.resolve(passkeys),
      rename: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    },
  };
}
