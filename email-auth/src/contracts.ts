export type EmailApiErrorCode =
  | "bad_json"
  | "email_unavailable"
  | "forbidden"
  | "internal_error"
  | "invalid_email"
  | "invalid_or_expired_code"
  | "invalid_request"
  | "method_not_allowed"
  | "not_found"
  | "rate_limited"
  | "request_too_large"
  | "user_unavailable";

export type EmailApiError = {
  readonly error: {
    readonly code: EmailApiErrorCode;
    readonly message: string;
  };
};
