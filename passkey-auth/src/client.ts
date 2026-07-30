import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { from_fn } from "@mewhhaha/typeclasses/task";
import { Do } from "@mewhhaha/typeclasses/typeclasses";
import {
  Left,
  Right,
  type EitherValue,
} from "@mewhhaha/typeclasses/either";
import { is_record } from "@blocks/typeclasses/http";
import type { Principal } from "@blocks/identity/contracts";
import {
  type ClientDecodeFailure,
  decode_principal_response,
  decoded_client_value,
} from "@blocks/identity/client-decoding";
import type { Passkey } from "./domain.ts";

export type { Passkey } from "./domain.ts";

export type PasskeyClient = {
  register(name: string): Promise<Principal>;
  login(options?: { readonly useBrowserAutofill?: boolean }): Promise<Principal>;
  step_up(): Promise<Principal>;
  list(): Promise<readonly Passkey[]>;
  rename(id: string, name: string): Promise<void>;
  delete(id: string): Promise<void>;
};

type BrowserRequestInit = RequestInit & {
  readonly credentials: "include";
};

export function create_passkey_client(baseUrl = ""): PasskeyClient {
  return {
    register(name) {
      return Do(function* () {
        const ceremony = yield* from_fn(() =>
          request_options<PublicKeyCredentialCreationOptionsJSON>(
            `${baseUrl}/api/auth/passkeys/registration/options`,
            is_registration_options,
          )
        );
        const response = yield* from_fn(() =>
          startRegistration({
            optionsJSON: ceremony.options,
          })
        );
        return yield* from_fn(() =>
          verify(
            `${baseUrl}/api/auth/passkeys/registration/verify`,
            {
              ceremonyId: ceremony.ceremonyId,
              name,
              response,
            },
          )
        );
      }).run();
    },

    login(options = {}) {
      return Do(function* () {
        const ceremony = yield* from_fn(() =>
          request_options<PublicKeyCredentialRequestOptionsJSON>(
            `${baseUrl}/api/auth/passkeys/login/options`,
            is_authentication_options,
          )
        );
        const response = yield* from_fn(() =>
          startAuthentication({
            optionsJSON: ceremony.options,
            useBrowserAutofill: options.useBrowserAutofill,
          })
        );
        return yield* from_fn(() =>
          verify(`${baseUrl}/api/auth/passkeys/login/verify`, {
            ceremonyId: ceremony.ceremonyId,
            response,
          })
        );
      }).run();
    },

    step_up() {
      return Do(function* () {
        const ceremony = yield* from_fn(() =>
          request_options<PublicKeyCredentialRequestOptionsJSON>(
            `${baseUrl}/api/auth/passkeys/step-up/options`,
            is_authentication_options,
          )
        );
        const response = yield* from_fn(() =>
          startAuthentication({
            optionsJSON: ceremony.options,
          })
        );
        return yield* from_fn(() =>
          verify(`${baseUrl}/api/auth/passkeys/step-up/verify`, {
            ceremonyId: ceremony.ceremonyId,
            response,
          })
        );
      }).run();
    },

    async list() {
      const response = await request(
        `${baseUrl}/api/auth/passkeys`,
        { method: "GET" },
      );
      const body: unknown = await response.json();
      return decoded_client_value(
        decode_passkeys_response(body),
        "passkey authentication",
      );
    },

    async rename(id, name) {
      await request(
        `${baseUrl}/api/auth/passkeys/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name }),
        },
      );
    },

    async delete(id) {
      await request(
        `${baseUrl}/api/auth/passkeys/${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
    },
  };
}

async function request_options<options>(
  url: string,
  is_options: (value: unknown) => value is options,
): Promise<{ readonly ceremonyId: string; readonly options: options }> {
  const response = await request(url, { method: "POST" });
  const body: unknown = await response.json();
  return decoded_client_value(
    decode_options_response(body, is_options),
    "passkey authentication",
  );
}

async function verify(url: string, body: unknown): Promise<Principal> {
  const response = await request(url, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const result: unknown = await response.json();
  return decoded_client_value(
    decode_principal_response(result),
    "passkey authentication",
  );
}

async function request(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");

  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
  }

  const browserRequest: BrowserRequestInit = {
    ...init,
    credentials: "include",
    headers,
  };
  const response = await fetch(url, browserRequest);

  if (response.ok) {
    return response;
  }

  const body = await response.text();
  throw new Error(`passkey request failed with ${response.status}: ${body}`);
}

function decode_options_response<options>(
  value: unknown,
  is_options: (candidate: unknown) => candidate is options,
): EitherValue<
  ClientDecodeFailure,
  { readonly ceremonyId: string; readonly options: options }
> {
  if (!is_record(value)) {
    return invalid_response("response body must be an object");
  }

  if (typeof value.ceremonyId !== "string") {
    return invalid_response("ceremonyId must be a string");
  }

  if (!is_options(value.options)) {
    return invalid_response("options are invalid");
  }

  return Right<
    ClientDecodeFailure,
    { readonly ceremonyId: string; readonly options: options }
  >({
    ceremonyId: value.ceremonyId,
    options: value.options,
  });
}

function decode_passkeys_response(
  value: unknown,
): EitherValue<ClientDecodeFailure, readonly Passkey[]> {
  if (!is_record(value) || !Array.isArray(value.passkeys)) {
    return invalid_response("passkeys must be an array");
  }

  if (!value.passkeys.every(is_passkey)) {
    return invalid_response("passkeys contain invalid fields");
  }

  return Right<ClientDecodeFailure, readonly Passkey[]>(value.passkeys);
}

function is_registration_options(
  value: unknown,
): value is PublicKeyCredentialCreationOptionsJSON {
  if (!is_record(value) || !is_record(value.rp) || !is_record(value.user)) {
    return false;
  }

  return typeof value.challenge === "string" &&
    typeof value.rp.name === "string" &&
    typeof value.user.id === "string" &&
    typeof value.user.name === "string" &&
    typeof value.user.displayName === "string" &&
    Array.isArray(value.pubKeyCredParams);
}

function is_authentication_options(
  value: unknown,
): value is PublicKeyCredentialRequestOptionsJSON {
  return is_record(value) && typeof value.challenge === "string";
}

function is_passkey(value: unknown): value is Passkey {
  if (!is_record(value) || !Array.isArray(value.transports)) {
    return false;
  }

  if (!value.transports.every(is_authenticator_transport)) {
    return false;
  }

  return typeof value.id === "string" &&
    typeof value.name === "string" &&
    (
      value.deviceType === "singleDevice" ||
      value.deviceType === "multiDevice"
    ) &&
    typeof value.backedUp === "boolean" &&
    typeof value.createdAt === "string" &&
    (
      value.lastUsedAt === null ||
      typeof value.lastUsedAt === "string"
    );
}

function is_authenticator_transport(
  value: unknown,
): value is Passkey["transports"][number] {
  return value === "ble" ||
    value === "cable" ||
    value === "hybrid" ||
    value === "internal" ||
    value === "nfc" ||
    value === "smart-card" ||
    value === "usb";
}

function invalid_response<item>(
  message: string,
): EitherValue<ClientDecodeFailure, item> {
  return Left<ClientDecodeFailure, item>(["invalid_response", message]);
}
