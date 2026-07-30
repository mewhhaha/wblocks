export const SESSION_COOKIE_NAME = "__Host-block-auth";

export type AuthenticationMethod = "email" | "passkey";

export type User = {
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type Session = {
  readonly id: string;
  readonly expiresAt: string;
  readonly emailVerifiedAt: string | null;
  readonly passkeyVerifiedAt: string | null;
};

export type Principal = {
  readonly user: User;
  readonly session: Session;
};

export type AuthenticationResult =
  | {
    readonly status: "authenticated";
    readonly principal: Principal;
  }
  | {
    readonly status: "unauthenticated";
  };

export type IssuedSession = {
  readonly principal: Principal;
  readonly setCookie: string;
};

export type SessionIssueResult =
  | {
    readonly status: "issued";
    readonly session: IssuedSession;
  }
  | {
    readonly status: "invalid_identity";
  }
  | {
    readonly status: "user_unavailable";
  };

export type UserLifecycleResult =
  | {
    readonly status: "updated";
  }
  | {
    readonly status: "not_found";
  };

export type UserDeletedEvent = {
  readonly version: 1;
  readonly eventId: string;
  readonly type: "user.deleted";
  readonly userId: string;
  readonly occurredAt: string;
};

export type IdentityApiErrorCode =
  | "forbidden"
  | "internal_error"
  | "method_not_allowed"
  | "not_found"
  | "recent_authentication_required"
  | "unauthenticated";

export type IdentityApiError = {
  readonly error: {
    readonly code: IdentityApiErrorCode;
    readonly message: string;
  };
};
