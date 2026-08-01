import type { ValidationValue } from "@mewhhaha/typeclasses/validation";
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

  if (outcome[0] === "invalid") {
    return FieldValidation.Invalid(outcome[1]);
  }

  if (outcome[1].origin !== value) {
    return FieldValidation.Invalid([{
      field,
      message: `must be an origin, received ${value}`,
    }]);
  }

  if (outcome[1].protocol === "https:") {
    return FieldValidation.Valid(["exact", outcome[1].origin]);
  }

  if (
    outcome[1].protocol === "http:" &&
    outcome[1].hostname === "localhost" &&
    outcome[1].port === ""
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

  if (outcome[0] === "invalid") {
    return parsed;
  }

  if (outcome[1].protocol === "https:") {
    return parsed;
  }

  if (
    outcome[1].protocol === "http:" &&
    outcome[1].hostname === "localhost" &&
    outcome[1].port === ""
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
