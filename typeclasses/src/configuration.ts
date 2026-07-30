import type { ValidationValue } from "@mewhhaha/typeclasses/validation";
import {
  FieldValidation,
  type FieldIssue,
} from "./validation.ts";

export function parse_https_origin(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], string> {
  const parsed = parse_url(field, value);
  const outcome = parsed.value();

  if (outcome[0] === "invalid") {
    return FieldValidation.Invalid(outcome[1]);
  }

  if (
    outcome[1].protocol !== "https:" ||
    outcome[1].origin !== value
  ) {
    return FieldValidation.Invalid([{
      field,
      message: `must be an HTTPS origin, received ${value}`,
    }]);
  }

  return FieldValidation.Valid(outcome[1].origin);
}

export function parse_https_url(
  field: string,
  value: string,
): ValidationValue<readonly FieldIssue[], URL> {
  const parsed = parse_url(field, value);
  const outcome = parsed.value();

  if (outcome[0] === "invalid") {
    return parsed;
  }

  if (outcome[1].protocol !== "https:") {
    return FieldValidation.Invalid([{
      field,
      message: `must use HTTPS, received ${value}`,
    }]);
  }

  return parsed;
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
