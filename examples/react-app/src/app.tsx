import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Left } from "@mewhhaha/typeclasses/either";
import type { TaskValue } from "@mewhhaha/typeclasses/task";
import {
  create_browser_auth_service,
  parse_email_callback,
  type AuthSnapshot,
  type EmailCallbackFailure,
} from "./auth.ts";

type AuthState =
  | readonly ["loading"]
  | readonly ["signed_out"]
  | readonly ["signed_in", AuthSnapshot]
  | readonly ["failed", string];

type Feedback = {
  readonly tone: "error" | "success";
  readonly message: string;
};

const auth_service = create_browser_auth_service();

export function auth_app() {
  const [auth_state, set_auth_state] = useState<AuthState>(["loading"]);
  const [email, set_email] = useState("");
  const [passkey_name, set_passkey_name] = useState("");
  const [pending_action, set_pending_action] = useState<string | null>(null);
  const [feedback, set_feedback] = useState<Feedback | null>(null);

  useEffect(() => {
    void initialize_auth();
  }, []);

  async function initialize_auth(): Promise<void> {
    try {
      if (window.location.pathname === "/auth/callback") {
        const parsed_code = parse_email_callback(window.location.hash).value();
        window.history.replaceState({}, "", "/");

        if (Left.is(parsed_code)) {
          set_auth_state([
            "failed",
            callback_failure_message(parsed_code[1]),
          ]);
          return;
        }

        const snapshot = await auth_service.verify_email_code(
          parsed_code[1],
        ).run();
        set_auth_state(["signed_in", snapshot]);
        return;
      }

      const snapshot = await auth_service.restore_session().run();

      if (snapshot === null) {
        set_auth_state(["signed_out"]);
        return;
      }

      set_auth_state(["signed_in", snapshot]);
    } catch (error) {
      set_auth_state(["failed", error_message(error)]);
    }
  }

  async function execute_task<item>(
    action: string,
    task: TaskValue<item>,
    on_success: (item: item) => void,
  ): Promise<void> {
    if (pending_action !== null) {
      return;
    }

    set_pending_action(action);
    set_feedback(null);

    try {
      const result = await task.run();
      on_success(result);
    } catch (error) {
      set_feedback({ tone: "error", message: error_message(error) });
    } finally {
      set_pending_action(null);
    }
  }

  function submit_email(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const address = email.trim();

    void execute_task(
      "Sending login link",
      auth_service.request_email_link(address),
      () => {
        set_feedback({
          tone: "success",
          message: `A login link was sent to ${address}. It expires in ten minutes.`,
        });
      },
    );
  }

  function login_with_passkey(): void {
    void execute_task(
      "Opening passkey",
      auth_service.login_with_passkey(),
      (snapshot) => {
        set_auth_state(["signed_in", snapshot]);
        set_feedback({ tone: "success", message: "Signed in with a passkey." });
      },
    );
  }

  function register_passkey(
    event: FormEvent<HTMLFormElement>,
  ): void {
    event.preventDefault();
    const name = passkey_name.trim();

    void execute_task(
      "Creating passkey",
      auth_service.register_passkey(name),
      (updated_snapshot) => {
        set_auth_state(["signed_in", updated_snapshot]);
        set_passkey_name("");
        set_feedback({
          tone: "success",
          message: `Passkey “${name}” is ready to use.`,
        });
      },
    );
  }

  function step_up_with_passkey(): void {
    void execute_task(
      "Verifying passkey",
      auth_service.step_up_with_passkey(),
      (snapshot) => {
        set_auth_state(["signed_in", snapshot]);
        set_feedback({
          tone: "success",
          message: "This session now has recent passkey verification.",
        });
      },
    );
  }

  function rename_passkey(snapshot: AuthSnapshot, id: string): void {
    const name = window.prompt("Give this passkey a new name");

    if (name === null || name.trim().length === 0) {
      return;
    }

    void execute_task(
      "Renaming passkey",
      auth_service.rename_passkey(snapshot, id, name.trim()),
      (updated_snapshot) => {
        set_auth_state(["signed_in", updated_snapshot]);
        set_feedback({ tone: "success", message: "Passkey renamed." });
      },
    );
  }

  function delete_passkey(snapshot: AuthSnapshot, id: string): void {
    if (!window.confirm("Delete this passkey? This cannot be undone.")) {
      return;
    }

    void execute_task(
      "Deleting passkey",
      auth_service.delete_passkey(snapshot, id),
      (updated_snapshot) => {
        set_auth_state(["signed_in", updated_snapshot]);
        set_feedback({ tone: "success", message: "Passkey deleted." });
      },
    );
  }

  function logout(): void {
    void execute_task("Signing out", auth_service.logout(), () => {
      set_auth_state(["signed_out"]);
      set_feedback({ tone: "success", message: "Signed out." });
    });
  }

  function logout_all(): void {
    void execute_task("Signing out everywhere", auth_service.logout_all(), () => {
      set_auth_state(["signed_out"]);
      set_feedback({
        tone: "success",
        message: "All sessions have been signed out.",
      });
    });
  }

  function delete_current_user(): void {
    if (!window.confirm("Delete your account and every passkey?")) {
      return;
    }

    void execute_task(
      "Deleting account",
      auth_service.delete_current_user(),
      () => {
        set_auth_state(["signed_out"]);
        set_feedback({ tone: "success", message: "Account deleted." });
      },
    );
  }

  let content: ReactNode;

  if (auth_state[0] === "loading") {
    content = (
      <section className="card loading-card" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Restoring your session…</p>
      </section>
    );
  } else if (auth_state[0] === "failed") {
    content = (
      <section className="card error-card">
        <p className="eyebrow">Authentication stopped</p>
        <h1>The login link could not be completed.</h1>
        <p>{auth_state[1]}</p>
        <button className="primary-button" onClick={() => window.location.assign("/")}>
          Start again
        </button>
      </section>
    );
  } else if (auth_state[0] === "signed_out") {
    content = (
      <div className="auth-grid">
        <section className="intro-panel">
          <p className="eyebrow">Blocks authentication</p>
          <h1>Sign in without a password.</h1>
          <p className="lede">
            Start with a short-lived email link. Once inside, add a passkey for
            a faster login next time.
          </p>
          <div className="security-note">
            <span aria-hidden="true">↗</span>
            <p>Login links expire after ten minutes and can only be used once.</p>
          </div>
        </section>

        <section className="card login-card">
          <form onSubmit={submit_email}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => set_email(event.target.value)}
              placeholder="you@example.com"
              required
            />
            <button className="primary-button" disabled={pending_action !== null}>
              Email me a login link
            </button>
          </form>

          <div className="divider"><span>or</span></div>

          <button
            className="secondary-button"
            onClick={login_with_passkey}
            disabled={pending_action !== null}
          >
            Sign in with a passkey
          </button>
        </section>
      </div>
    );
  } else {
    const snapshot = auth_state[1];
    content = (
      <div className="account-layout">
        <section className="account-heading">
          <div>
            <p className="eyebrow">Signed in</p>
            <h1>{snapshot.principal.user.email}</h1>
            <p>
              Session expires {format_date(snapshot.principal.session.expiresAt)}
            </p>
          </div>
          <button className="text-button" onClick={logout} disabled={pending_action !== null}>
            Sign out
          </button>
        </section>

        <div className="account-grid">
          <section className="card passkey-card">
            <div className="card-heading">
              <div>
                <p className="eyebrow">Passkeys</p>
                <h2>Your sign-in methods</h2>
              </div>
              <span className="count-badge">{snapshot.passkeys.length}</span>
            </div>

            {snapshot.passkeys.length === 0 && (
              <p className="empty-state">
                No passkeys yet. Add one to sign in without opening your email.
              </p>
            )}

            <ul className="passkey-list">
              {snapshot.passkeys.map((passkey) => (
                <li key={passkey.id}>
                  <div>
                    <strong>{passkey.name}</strong>
                    <span>
                      Added {format_date(passkey.createdAt)} · {passkey.deviceType}
                    </span>
                  </div>
                  <div className="row-actions">
                    <button
                      className="text-button"
                      onClick={() => rename_passkey(snapshot, passkey.id)}
                      disabled={pending_action !== null}
                    >
                      Rename
                    </button>
                    <button
                      className="danger-link"
                      onClick={() => delete_passkey(snapshot, passkey.id)}
                      disabled={pending_action !== null}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            <form className="inline-form" onSubmit={register_passkey}>
              <label htmlFor="passkey-name">New passkey name</label>
              <div>
                <input
                  id="passkey-name"
                  value={passkey_name}
                  onChange={(event) => set_passkey_name(event.target.value)}
                  placeholder="Work laptop"
                  minLength={1}
                  maxLength={80}
                  required
                />
                <button className="primary-button" disabled={pending_action !== null}>
                  Add passkey
                </button>
              </div>
            </form>
          </section>

          <aside className="card session-card">
            <p className="eyebrow">Current session</p>
            <h2>Verification</h2>
            <dl>
              <div>
                <dt>Email</dt>
                <dd>{verification_status(snapshot.principal.session.emailVerifiedAt)}</dd>
              </div>
              <div>
                <dt>Passkey</dt>
                <dd>{verification_status(snapshot.principal.session.passkeyVerifiedAt)}</dd>
              </div>
            </dl>
            <button
              className="secondary-button"
              onClick={step_up_with_passkey}
              disabled={pending_action !== null || snapshot.passkeys.length === 0}
            >
              Verify with a passkey
            </button>
            <button className="text-button full-width" onClick={logout_all} disabled={pending_action !== null}>
              Sign out every session
            </button>
            <button className="danger-link full-width" onClick={delete_current_user} disabled={pending_action !== null}>
              Delete account
            </button>
          </aside>
        </div>
      </div>
    );
  }

  let feedback_class = "feedback";

  if (feedback !== null && feedback.tone === "error") {
    feedback_class = "feedback feedback-error";
  }

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="/" aria-label="Blocks example home">
          <span className="brand-mark" aria-hidden="true">B</span>
          blocks
        </a>
        <span className="example-label">React example</span>
      </header>

      <div className="page-content">{content}</div>

      {feedback !== null && (
        <div className={feedback_class} role="status">
          {feedback.message}
        </div>
      )}

      {pending_action !== null && (
        <div className="pending-pill" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          {pending_action}
        </div>
      )}
    </main>
  );
}

function callback_failure_message(failure: EmailCallbackFailure): string {
  if (failure[0] === "missing_code") {
    return "The callback URL does not contain an email login code.";
  }

  return `The callback contains an invalid login code: ${failure[1]}`;
}

function verification_status(timestamp: string | null): string {
  if (timestamp === null) {
    return "Not verified";
  }

  return format_date(timestamp);
}

function format_date(timestamp: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function error_message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
