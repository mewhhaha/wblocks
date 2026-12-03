import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { createTestHarness } from "wrangler";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  COSEALG,
  isoBase64URL,
  isoCBOR,
} from "@simplewebauthn/server/helpers";
import { create_email_runtime } from "../../email-auth/src/runtime.ts";
import { create_passkey_runtime } from "../src/runtime.ts";

const origin = "https://app.example.com";
const rp_id = "app.example.com";
const server = createTestHarness({
  workers: [
    {
      configPath: "email-auth/wrangler.jsonc",
      bindingOverrides: { EMAIL: "captured-email" },
      vars: {
        PUBLIC_ORIGIN: origin,
        EMAIL_CALLBACK_URL: `${origin}/auth/callback`,
        EMAIL_FROM_ADDRESS: "auth@example.com",
        EMAIL_FROM_NAME: "Example App",
      },
    },
    {
      configPath: "identity/wrangler.jsonc",
      vars: { PUBLIC_ORIGIN: origin },
    },
    { configPath: "identity/email-issuer.wrangler.jsonc" },
    { configPath: "identity/passkey-issuer.wrangler.jsonc" },
    {
      configPath: "passkey-auth/wrangler.jsonc",
      vars: {
        EXPECTED_ORIGIN: origin,
        RP_ID: rp_id,
        RP_NAME: "Example App",
      },
    },
    { configPath: "test-support/email/wrangler.jsonc" },
  ],
});

beforeAll(async () => {
  await server.listen();
});

beforeEach(async () => {
  await server.reset();

  await Promise.all([
    identity_worker().applyD1Migrations("IDENTITY_DB"),
    email_worker().applyD1Migrations("EMAIL_DB"),
    passkey_worker().applyD1Migrations("PASSKEY_DB"),
  ]);
});

afterAll(async () => {
  await server.close();
});

describe("runtime interpreters", () => {
  it("consumes an active D1 magic link once and rejects an expired link", async () => {
    const runtime = create_email_runtime(await email_worker().getEnv());
    await runtime.store_magic_link({
      id: "magic-link-1",
      email: "ada@example.com",
      codeHash: "code-hash",
      createdAt: 1_000,
      expiresAt: 2_000,
    });
    await runtime.store_magic_link({
      id: "magic-link-2",
      email: "grace@example.com",
      codeHash: "expired-code-hash",
      createdAt: 1_000,
      expiresAt: 1_400,
    });

    const first = await runtime.consume_magic_link("code-hash", 1_500);
    const replay = await runtime.consume_magic_link("code-hash", 1_600);
    const expired = await runtime.consume_magic_link(
      "expired-code-hash",
      1_500,
    );

    expect(first).toEqual({
      id: "magic-link-1",
      email: "ada@example.com",
    });
    expect(replay).toBeNull();
    expect(expired).toBeNull();
  });

  it("enforces authoritative email address and global limits exactly", async () => {
    const runtime = create_email_runtime(await email_worker().getEnv());

    const first_address = await runtime.limit_email_authoritative(
      "address-1",
      1_000,
      1,
      2,
    );
    const repeated_address = await runtime.limit_email_authoritative(
      "address-1",
      1_000,
      1,
      2,
    );
    const second_address = await runtime.limit_email_authoritative(
      "address-2",
      1_000,
      1,
      2,
    );
    const global_exhausted = await runtime.limit_email_authoritative(
      "address-3",
      1_000,
      1,
      2,
    );

    expect([
      first_address,
      repeated_address,
      second_address,
      global_exhausted,
    ]).toEqual([true, false, true, false]);
  });

  it("round-trips passkey bytes and applies a monotonic counter update", async () => {
    const runtime = create_passkey_runtime(await passkey_worker().getEnv());
    const user_id = "011b7d50-79da-4a06-9a35-6ec90ccf20fe";
    const proposed_handle = new Uint8Array([1, 2, 3, 4]);
    const handle = await runtime.get_or_create_user_handle(
      user_id,
      proposed_handle,
      1_000,
    );
    const stored = await runtime.store_passkey({
      userId: user_id,
      name: "Laptop",
      passkey: {
        id: "credential-1",
        publicKey: new Uint8Array([5, 6, 7, 8]),
        counter: 0,
        transports: ["internal"],
        deviceType: "singleDevice",
        backedUp: false,
      },
      now: 1_000,
    });
    const updated = await runtime.update_passkey_usage({
      id: "credential-1",
      previousCounter: 0,
      counter: 1,
      deviceType: "singleDevice",
      backedUp: false,
      now: 2_000,
    });
    const repeated_update = await runtime.update_passkey_usage({
      id: "credential-1",
      previousCounter: 0,
      counter: 2,
      deviceType: "singleDevice",
      backedUp: false,
      now: 3_000,
    });

    expect(handle).toEqual(proposed_handle);
    expect(stored).toBe(true);
    expect(updated).toBe(true);
    expect(repeated_update).toBe(false);
    expect(await runtime.find_passkey("credential-1")).toEqual({
      id: "credential-1",
      userId: user_id,
      name: "Laptop",
      publicKey: new Uint8Array([5, 6, 7, 8]),
      counter: 1,
      transports: ["internal"],
      deviceType: "singleDevice",
      backedUp: false,
      createdAt: 1_000,
      lastUsedAt: 2_000,
    });
  });

  it("enforces the authoritative passkey limit exactly", async () => {
    const runtime = create_passkey_runtime(await passkey_worker().getEnv());

    const first = await runtime.limit_login_options_authoritative(1_000, 2);
    const second = await runtime.limit_login_options_authoritative(1_000, 2);
    const third = await runtime.limit_login_options_authoritative(1_000, 2);

    expect([first, second, third]).toEqual([true, true, false]);
  });
});

describe("email authentication flow", () => {
  it("delivers a one-time link and authenticates it through identity", async () => {
    const issued = await issue_email_session("ada@example.com");
    const authenticated = await identity_worker().fetch(
      `${origin}/api/auth/session`,
      { headers: { cookie: issued.cookie } },
    );
    const replay = await verify_email_code(issued.code);

    expect(authenticated.status).toBe(200);
    expect(await authenticated.json()).toEqual({
      principal: issued.principal,
    });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({
      error: {
        code: "invalid_or_expired_code",
        message: "email authentication code is invalid or expired",
      },
    });
  });

  it("enforces the authoritative per-address limit", async () => {
    const statuses: number[] = [];

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await email_worker().fetch(
        `${origin}/api/auth/email/request`,
        {
          method: "POST",
          headers: origin_headers(),
          body: JSON.stringify({ email: "limited@example.com" }),
        },
      );
      statuses.push(response.status);
    }

    expect(statuses).toEqual([204, 204, 204, 429]);

    const limited = await email_worker().fetch(
      `${origin}/api/auth/email/request`,
      {
        method: "POST",
        headers: origin_headers(),
        body: JSON.stringify({ email: "limited@example.com" }),
      },
    );
    expect(limited.headers.get("retry-after")).toBe("60");
  });
});

describe("passkey authentication flow", () => {
  it.each(["ES256", "ML-DSA-44"] as const)("registers and signs in with a %s passkey", async (algorithm) => {
    const email_session = await issue_email_session("grace@example.com");
    const registration_options_response = await passkey_worker().fetch(
      `${origin}/api/auth/passkeys/registration/options`,
      {
        method: "POST",
        headers: authenticated_headers(email_session.cookie),
      },
    );
    const registration_options = await options_response(
      registration_options_response,
    );
    const virtual_passkey = await create_virtual_passkey(
      registration_options.challenge,
      algorithm,
    );
    const registration_response = await passkey_worker().fetch(
      `${origin}/api/auth/passkeys/registration/verify`,
      {
        method: "POST",
        headers: authenticated_headers(email_session.cookie),
        body: JSON.stringify({
          ceremonyId: registration_options.ceremony_id,
          name: "Laptop",
          response: virtual_passkey.registration,
        }),
      },
    );
    if (registration_response.status !== 200) {
      throw new Error(
        `passkey registration returned ${registration_response.status}: ${await registration_response.text()}`,
      );
    }

    const login_options_response = await passkey_worker().fetch(
      `${origin}/api/auth/passkeys/login/options`,
      {
        method: "POST",
        headers: origin_headers(),
      },
    );
    const login_options = await options_response(login_options_response);
    const authentication = await create_authentication_response(
      virtual_passkey,
      login_options.challenge,
      1,
    );
    const passkey_runtime = create_passkey_runtime(
      await passkey_worker().getEnv(),
    );
    const stored_passkey = await passkey_runtime.find_passkey(
      virtual_passkey.credential_id,
    );
    if (stored_passkey === null) {
      throw new Error(
        `registered passkey ${virtual_passkey.credential_id} was not stored`,
      );
    }

    const direct_verification = await passkey_runtime.verify_authentication({
      response: authentication,
      challenge: login_options.challenge,
      passkey: stored_passkey,
    });
    if (direct_verification === null) {
      throw new Error("generated WebAuthn authentication was not verified");
    }

    const login_response = await passkey_worker().fetch(
      `${origin}/api/auth/passkeys/login/verify`,
      {
        method: "POST",
        headers: origin_headers(),
        body: JSON.stringify({
          ceremonyId: login_options.ceremony_id,
          response: authentication,
        }),
      },
    );
    if (login_response.status !== 200) {
      throw new Error(
        `passkey login returned ${login_response.status}: ${await login_response.text()}`,
      );
    }

    const login_cookie = required_header(login_response, "set-cookie");
    const identity_response = await identity_worker().fetch(
      `${origin}/api/auth/session`,
      { headers: { cookie: login_cookie } },
    );
    const passkeys_response = await passkey_worker().fetch(
      `${origin}/api/auth/passkeys`,
      { headers: { cookie: login_cookie } },
    );

    expect(registration_response.status).toBe(200);
    expect(login_response.status).toBe(200);
    expect(identity_response.status).toBe(200);
    expect(await identity_response.json()).toMatchObject({
      principal: {
        user: { email: "grace@example.com" },
        session: {
          emailVerifiedAt: null,
          passkeyVerifiedAt: expect.any(String),
        },
      },
    });
    expect(passkeys_response.status).toBe(200);
    expect(await passkeys_response.json()).toMatchObject({
      passkeys: [{
        id: virtual_passkey.credential_id,
        name: "Laptop",
        lastUsedAt: expect.any(String),
      }],
    });
  });
});

function identity_worker() {
  return server.getWorker<
    IdentityEnv,
    typeof import("../../identity/src/worker.ts")
  >("block-identity");
}

function email_worker() {
  return server.getWorker<
    EmailEnv,
    typeof import("../../email-auth/src/worker.ts")
  >("block-email-auth");
}

function passkey_worker() {
  return server.getWorker<
    PasskeyEnv,
    typeof import("../src/worker.ts")
  >("block-passkey-auth");
}

function captured_email_worker() {
  return server.getWorker<
    MockEmailEnv,
    typeof import("../../test-support/email/src/worker.ts")
  >("captured-email");
}

type HarnessResponse = Awaited<
  ReturnType<ReturnType<typeof email_worker>["fetch"]>
>;

async function issue_email_session(email: string) {
  const request_response = await email_worker().fetch(
    `${origin}/api/auth/email/request`,
    {
      method: "POST",
      headers: origin_headers(),
      body: JSON.stringify({ email }),
    },
  );

  if (request_response.status !== 204) {
    throw new Error(
      `email link request returned ${request_response.status}: ${await request_response.text()}`,
    );
  }

  const captured = await (
    await captured_email_worker().getExport()
  ).get_latest_email();

  if (captured === null) {
    throw new Error(`email link for ${email} was not delivered`);
  }

  if (captured.to !== email) {
    throw new Error(
      `email link for ${email} was delivered to ${captured.to}`,
    );
  }

  if (captured.subject !== "Sign in to your account") {
    throw new Error(
      `email link for ${email} used unexpected subject ${captured.subject}`,
    );
  }

  const code = code_from_email(captured.text);
  const verify_response = await verify_email_code(code);

  if (verify_response.status !== 200) {
    throw new Error(
      `email verification returned ${verify_response.status}: ${await verify_response.text()}`,
    );
  }

  return {
    code,
    cookie: required_header(verify_response, "set-cookie"),
    principal: required_record(
      await response_record(verify_response),
      "principal",
    ),
  };
}

function verify_email_code(code: string): Promise<HarnessResponse> {
  return email_worker().fetch(
    `${origin}/api/auth/email/verify`,
    {
      method: "POST",
      headers: origin_headers(),
      body: JSON.stringify({ code }),
    },
  );
}

function code_from_email(text: string): string {
  const match = /#code=([A-Za-z0-9_-]{43})/u.exec(text);

  if (match === null || match[1] === undefined) {
    throw new Error(`authentication email contains no code: ${text}`);
  }

  return match[1];
}

function origin_headers(): Readonly<Record<string, string>> {
  return {
    "content-type": "application/json",
    origin,
  };
}

function authenticated_headers(
  cookie: string,
): Readonly<Record<string, string>> {
  return {
    ...origin_headers(),
    cookie,
  };
}

async function options_response(response: HarnessResponse) {
  if (response.status !== 200) {
    throw new Error(
      `passkey options returned ${response.status}: ${await response.text()}`,
    );
  }

  const body = await response_record(response);
  const options = required_record(body, "options");

  return {
    ceremony_id: required_string(body, "ceremonyId"),
    challenge: required_string(options, "challenge"),
  };
}

async function response_record(
  response: HarnessResponse,
): Promise<Readonly<Record<string, unknown>>> {
  const value: unknown = await response.json();

  if (!is_record(value)) {
    throw new Error(`response body is not an object: ${JSON.stringify(value)}`);
  }

  return value;
}

function required_record(
  value: Readonly<Record<string, unknown>>,
  field: string,
): Readonly<Record<string, unknown>> {
  const nested = value[field];

  if (!is_record(nested)) {
    throw new Error(
      `response field ${field} is not an object: ${JSON.stringify(nested)}`,
    );
  }

  return nested;
}

function required_string(
  value: Readonly<Record<string, unknown>>,
  field: string,
): string {
  const nested = value[field];

  if (typeof nested !== "string") {
    throw new Error(
      `response field ${field} is not a string: ${JSON.stringify(nested)}`,
    );
  }

  return nested;
}

function required_header(response: HarnessResponse, name: string): string {
  const value = response.headers.get(name);

  if (value === null) {
    throw new Error(`response ${response.status} is missing header ${name}`);
  }

  return value;
}

function is_record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type VirtualPasskey = {
  readonly credential_id: string;
  readonly key_pair: CryptoKeyPair;
  readonly algorithm: "ES256" | "ML-DSA-44";
  readonly registration: RegistrationResponseJSON;
};

type CborValue = Parameters<typeof isoCBOR.encode>[0];

async function create_virtual_passkey(
  challenge: string,
  algorithm: VirtualPasskey["algorithm"],
): Promise<VirtualPasskey> {
  const key_algorithm = { name: "ECDSA", namedCurve: "P-256" };
  let format: "raw" | "raw-public" = "raw";
  if (algorithm === "ML-DSA-44") {
    key_algorithm.name = algorithm;
    format = "raw-public";
  }
  const generated_key = await crypto.subtle.generateKey(
    key_algorithm,
    true,
    ["sign", "verify"],
  );
  if (!is_crypto_key_pair(generated_key)) {
    throw new Error("WebAuthn test key generation did not return a key pair");
  }

  const key_pair = generated_key;
  const exported_public_key = await crypto.subtle.exportKey(
    format,
    key_pair.publicKey,
  );
  if (!(exported_public_key instanceof ArrayBuffer)) {
    throw new Error("WebAuthn test public key was not exported as bytes");
  }

  const raw_public_key = new Uint8Array(
    exported_public_key,
  );
  const credential_id_bytes = owned_bytes(new TextEncoder().encode(
    "test-credential",
  ));
  const credential_id = isoBase64URL.fromBuffer(credential_id_bytes);
  const public_key = new Map<string | number, CborValue>();
  if (algorithm === "ML-DSA-44") {
    public_key.set(1, 7);
    public_key.set(3, COSEALG.ML_DSA_44);
    public_key.set(-1, raw_public_key);
  } else {
    public_key.set(1, 2);
    public_key.set(3, -7);
    public_key.set(-1, 1);
    public_key.set(-2, raw_public_key.slice(1, 33));
    public_key.set(-3, raw_public_key.slice(33, 65));
  }

  const rp_id_hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rp_id)),
  );
  const authenticator_bytes = concat_bytes(
    rp_id_hash,
    new Uint8Array([0x45]),
    uint32_bytes(0),
    new Uint8Array(16),
    uint16_bytes(credential_id_bytes.byteLength),
    credential_id_bytes,
    owned_bytes(isoCBOR.encode(public_key)),
  );
  const attestation = new Map<string | number, CborValue>();
  attestation.set("fmt", "none");
  attestation.set("attStmt", new Map<string | number, CborValue>());
  attestation.set("authData", authenticator_bytes);
  const client_bytes = client_data_bytes("webauthn.create", challenge);

  return {
    credential_id,
    key_pair,
    algorithm,
    registration: {
      id: credential_id,
      rawId: credential_id,
      response: {
        attestationObject: isoBase64URL.fromBuffer(
          owned_bytes(isoCBOR.encode(attestation)),
        ),
        clientDataJSON: isoBase64URL.fromBuffer(client_bytes),
        transports: ["internal"],
      },
      type: "public-key",
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    },
  };
}

async function create_authentication_response(
  passkey: VirtualPasskey,
  challenge: string,
  counter: number,
): Promise<AuthenticationResponseJSON> {
  const rp_id_hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rp_id)),
  );
  const authenticator_bytes = concat_bytes(
    rp_id_hash,
    new Uint8Array([0x05]),
    uint32_bytes(counter),
  );
  const client_bytes = client_data_bytes("webauthn.get", challenge);
  const client_hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", client_bytes),
  );
  const algorithm = { name: "ECDSA", hash: "SHA-256" };
  if (passkey.algorithm === "ML-DSA-44") {
    algorithm.name = passkey.algorithm;
  }
  const signature = await crypto.subtle.sign(
    algorithm,
    passkey.key_pair.privateKey,
    concat_bytes(authenticator_bytes, client_hash),
  );

  let signature_bytes = new Uint8Array(signature);
  if (passkey.algorithm === "ES256") {
    signature_bytes = owned_bytes(der_ecdsa_signature(signature_bytes));
  }
  return {
    id: passkey.credential_id,
    rawId: passkey.credential_id,
    response: {
      authenticatorData: isoBase64URL.fromBuffer(authenticator_bytes),
      clientDataJSON: isoBase64URL.fromBuffer(client_bytes),
      signature: isoBase64URL.fromBuffer(signature_bytes),
    },
    type: "public-key",
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

function client_data_bytes(
  type: "webauthn.create" | "webauthn.get",
  challenge: string,
): Uint8Array<ArrayBuffer> {
  return owned_bytes(new TextEncoder().encode(JSON.stringify({
    type,
    challenge,
    origin,
    crossOrigin: false,
  })));
}

function uint16_bytes(value: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value);
  return bytes;
}

function uint32_bytes(value: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function concat_bytes(
  ...chunks: readonly Uint8Array<ArrayBuffer>[]
): Uint8Array<ArrayBuffer> {
  let length = 0;

  for (const chunk of chunks) {
    length += chunk.byteLength;
  }

  const result = new Uint8Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

function der_ecdsa_signature(
  signature: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  if (signature.byteLength !== 64) {
    throw new Error(
      `WebAuthn test signature has ${signature.byteLength} bytes instead of 64`,
    );
  }

  const r = der_integer(signature.slice(0, 32));
  const s = der_integer(signature.slice(32, 64));
  return concat_bytes(
    new Uint8Array([0x30, r.byteLength + s.byteLength]),
    r,
    s,
  );
}

function der_integer(
  value: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  let offset = 0;

  while (offset < value.byteLength - 1 && value[offset] === 0) {
    offset += 1;
  }

  const bytes = value.slice(offset);
  let leading_zero = new Uint8Array(0);
  const first = bytes[0];

  if (first === undefined) {
    throw new Error("WebAuthn test signature integer is empty");
  }

  if ((first & 0x80) !== 0) {
    leading_zero = new Uint8Array([0]);
  }

  return concat_bytes(
    new Uint8Array([0x02, leading_zero.byteLength + bytes.byteLength]),
    leading_zero,
    bytes,
  );
}

function owned_bytes(
  value: Uint8Array<ArrayBufferLike>,
): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(value.byteLength);
  result.set(value);
  return result;
}

function is_crypto_key_pair(
  value: CryptoKey | CryptoKeyPair,
): value is CryptoKeyPair {
  return "privateKey" in value && "publicKey" in value;
}
