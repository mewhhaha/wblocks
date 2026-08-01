import {
  Invalid,
  type ValidationValue,
} from "@mewhhaha/typeclasses/validation";
import {
  FieldValidation,
  type FieldIssue,
} from "./validation.ts";
import type { OriginPolicy } from "./http.ts";

export function parse_application_origin(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], OriginPolicy> {
  const parsed = parse_url(field, value);
  const outcome = parsed.value();

  if (Invalid.is(outcome)) {
    const [, issues] = outcome;
    return FieldValidation.Invalid(issues);
  }

  const [, url] = outcome;

  if (url.origin !== value) {
    return FieldValidation.Invalid([{
      field,
      message: `must be an origin, received ${value}`,
    }]);
  }

  if (url.protocol === "https:") {
    return FieldValidation.Valid(["exact", url.origin]);
  }

  if (
    url.protocol === "http:" &&
    url.hostname === "localhost" &&
    url.port === ""
  ) {
    return FieldValidation.Valid(["localhost", "http://localhost"]);
  }

  return FieldValidation.Invalid([{
    field,
    message:
      `must be an HTTPS origin or http://localhost, received ${value}`,
  }]);
}

export function parse_application_url(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], URL> {
  const parsed = parse_url(field, value);
  const outcome = parsed.value();

  if (Invalid.is(outcome)) {
    return parsed;
  }

  const [, url] = outcome;

  if (url.protocol === "https:") {
    return parsed;
  }

  if (
    url.protocol === "http:" &&
    url.hostname === "localhost" &&
    url.port === ""
  ) {
    return parsed;
  }

  return FieldValidation.Invalid([{
    field,
    message:
      `must use HTTPS or the port-independent http://localhost origin, received ${value}`,
  }]);
}

export function parse_non_empty(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], string> {
  if (value.trim() === "") {
    return FieldValidation.Invalid([{
      field,
      message: "must not be empty",
    }]);
  }

  return FieldValidation.Valid(value);
}

export function configuration_error(
  issues: readonly FieldIssue[],
): Error {
  const evidence = issues
    .map((issue) => `${issue.field}: ${issue.message}`)
    .join("; ");
  return new Error(`invalid Worker configuration: ${evidence}`);
}

function parse_url(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], URL> {
  try {
    return FieldValidation.Valid(new URL(value));
  } catch {
    return FieldValidation.Invalid([{
      field,
      message: `must be a URL, received ${value}`,
    }]);
  }
}
