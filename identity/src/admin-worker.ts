import { WorkerEntrypoint } from "cloudflare:workers";
import type { UserLifecycleResult } from "./contracts.ts";
import {
  delete_user_by_id_program,
  disable_user_program,
  enable_user_program,
} from "./program.ts";
import {
  execute_identity_repository,
  user_lifecycle_result,
} from "./rpc.ts";

export default class IdentityAdminWorker
  extends WorkerEntrypoint<IdentityAdminEnv> {
  async disable_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute_identity_repository(
      disable_user_program(user_id),
      this.env.IDENTITY_DB,
    );
    return user_lifecycle_result(execution.outcome);
  }

  async enable_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute_identity_repository(
      enable_user_program(user_id),
      this.env.IDENTITY_DB,
    );
    return user_lifecycle_result(execution.outcome);
  }

  async delete_user(user_id: string): Promise<UserLifecycleResult> {
    const execution = await execute_identity_repository(
      delete_user_by_id_program(user_id),
      this.env.IDENTITY_DB,
    );
    return user_lifecycle_result(execution.outcome);
  }
}
