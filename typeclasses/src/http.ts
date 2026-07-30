export type JsonReadResult =
  | readonly ["parsed", unknown]
  | readonly ["bad_json", string]
  | readonly ["too_large"];

export async function read_bounded_json(
  request: Request,
  maximum_bytes: number,
): Promise<JsonReadResult> {
  const declared_length = request.headers.get("content-length");

  if (
    declared_length !== null &&
    Number.parseInt(declared_length, 10) > maximum_bytes
  ) {
    return ["too_large"];
  }

  if (request.body === null) {
    return ["bad_json", "request body is missing"];
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byte_length = 0;

  while (true) {
    const chunk = await reader.read();

    if (chunk.done) {
      break;
    }

    byte_length += chunk.value.byteLength;

    if (byte_length > maximum_bytes) {
      await reader.cancel();
      return ["too_large"];
    }

    chunks.push(chunk.value);
  }

  const bytes = new Uint8Array(byte_length);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return ["parsed", JSON.parse(new TextDecoder().decode(bytes))];
  } catch (error) {
    return ["bad_json", error_message(error)];
  }
}

export function is_record(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function json_response(
  value: unknown,
  status = 200,
  set_cookie?: string,
): Response {
  const headers = new Headers({ "cache-control": "no-store" });

  if (set_cookie !== undefined) {
    headers.set("set-cookie", set_cookie);
  }

  return Response.json(value, { status, headers });
}

export function no_content(headers?: HeadersInit): Response {
  const response_headers = new Headers(headers);
  response_headers.set("cache-control", "no-store");
  return new Response(null, { status: 204, headers: response_headers });
}

export function origin_matches(
  request: Request,
  expected_origin: string,
): boolean {
  return request.headers.get("origin") === expected_origin;
}

export function error_message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
