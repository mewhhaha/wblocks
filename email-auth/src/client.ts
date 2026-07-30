import type { Principal } from "@blocks/identity/contracts";
import {
  decode_principal_response,
  decoded_client_value,
} from "@blocks/identity/client-decoding";

export type EmailAuthClient = {
  request_email_link(email: string): Promise<void>;
  verify_email_code(code: string): Promise<Principal>;
};

type BrowserRequestInit = RequestInit & {
  readonly credentials: "include";
};

export function create_email_auth_client(baseUrl = ""): EmailAuthClient {
  return {
    async request_email_link(email) {
      await request_json(`${baseUrl}/api/auth/email/request`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },

    async verify_email_code(code) {
      const response = await request_json(
        `${baseUrl}/api/auth/email/verify`,
        {
          method: "POST",
          body: JSON.stringify({ code }),
        },
      );
      const body: unknown = await response.json();
      return decoded_client_value(
        decode_principal_response(body),
        "email authentication",
      );
    },
  };
}

async function request_json(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("content-type", "application/json");
  const request: BrowserRequestInit = {
    ...init,
    headers,
    credentials: "include",
  };
  const response = await fetch(url, request);

  if (response.ok) {
    return response;
  }

  const body = await response.text();
  throw new Error(
    `email authentication request failed with ${response.status}: ${body}`,
  );
}
