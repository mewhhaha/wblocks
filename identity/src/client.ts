import type { Principal } from "./contracts.ts";
import {
  decode_principal_response,
  decoded_client_value,
} from "./client-decoding.ts";

export type IdentityClient = {
  get_session(): Promise<Principal | null>;
  logout(): Promise<void>;
  logout_all(): Promise<void>;
  delete_current_user(): Promise<void>;
};

type BrowserRequestInit = RequestInit & {
  readonly credentials: "include";
};

export function create_identity_client(baseUrl = ""): IdentityClient {
  return {
    async get_session() {
      const request: BrowserRequestInit = {
        credentials: "include",
        headers: { accept: "application/json" },
      };
      const response = await fetch(`${baseUrl}/api/auth/session`, request);

      if (response.status === 401) {
        return null;
      }

      await require_success(response);
      const body: unknown = await response.json();
      return decoded_client_value(
        decode_principal_response(body),
        "identity",
      );
    },

    async logout() {
      await request_json(`${baseUrl}/api/auth/logout`, { method: "POST" });
    },

    async logout_all() {
      await request_json(`${baseUrl}/api/auth/logout-all`, { method: "POST" });
    },

    async delete_current_user() {
      await request_json(`${baseUrl}/api/auth/user`, { method: "DELETE" });
    },
  };
}

async function request_json(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  const request: BrowserRequestInit = {
    ...init,
    headers,
    credentials: "include",
  };
  const response = await fetch(url, request);
  await require_success(response);
  return response;
}

async function require_success(response: Response): Promise<void> {
  if (response.ok) {
    return;
  }

  const body = await response.text();
  throw new Error(`identity request failed with ${response.status}: ${body}`);
}
