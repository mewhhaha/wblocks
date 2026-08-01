import { WorkerEntrypoint } from "cloudflare:workers";
import type { SessionIssueResult } from "./contracts.ts";
import { complete_email_authentication_program } from "./program.ts";
import {
  execute_identity_repository,
  session_issue_result,
} from "./rpc.ts";

export default class IdentityEmailIssuerWorker
  extends WorkerEntrypoint<IdentityEmailIssuerEnv> {
  async complete_email_authentication(
    email: string,
  ): Promise<SessionIssueResult> {
    const execution = await execute_identity_repository(
      complete_email_authentication_program(email),
      this.env.IDENTITY_DB,
    );
    return session_issue_result(execution.outcome);
  }
}
