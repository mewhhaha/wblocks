import { WorkerEntrypoint } from "cloudflare:workers";
import type { SessionIssueResult } from "./contracts.ts";
import {
  complete_passkey_authentication_program,
  complete_passkey_step_up_program,
} from "./program.ts";
import {
  execute_identity_repository,
  session_issue_result,
} from "./rpc.ts";

export default class IdentityPasskeyIssuerWorker
  extends WorkerEntrypoint<IdentityPasskeyIssuerEnv> {
  async complete_passkey_authentication(
    user_id: string,
  ): Promise<SessionIssueResult> {
    const execution = await execute_identity_repository(
      complete_passkey_authentication_program(user_id),
      this.env.IDENTITY_DB,
    );
    return session_issue_result(execution.outcome);
  }

  async complete_passkey_step_up(input: {
    readonly userId: string;
    readonly sessionId: string;
  }): Promise<SessionIssueResult> {
    const execution = await execute_identity_repository(
      complete_passkey_step_up_program(input),
      this.env.IDENTITY_DB,
    );
    return session_issue_result(execution.outcome);
  }
}
