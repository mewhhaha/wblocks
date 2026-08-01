import { DurableObject } from "cloudflare:workers";

const GLOBAL_COUNTER = "global";
const RETENTION_MS = 2 * 60_000;

export class EmailRateLimiter extends DurableObject<EmailEnv> {
  async check_email_limit(
    email_hash: string,
    address_limit: number,
    global_limit: number,
  ): Promise<boolean> {
    const alarm = await this.ctx.storage.getAlarm();

    if (alarm === null) {
      await this.ctx.storage.setAlarm(Date.now() + RETENTION_MS);
    }

    return await this.ctx.storage.transaction(async (transaction) => {
      const counts = await transaction.get<number>([
        GLOBAL_COUNTER,
        email_hash,
      ]);
      let global_count = counts.get(GLOBAL_COUNTER);
      let address_count = counts.get(email_hash);

      if (global_count === undefined) {
        global_count = 0;
      }

      if (address_count === undefined) {
        address_count = 0;
      }

      if (address_count >= address_limit) {
        return false;
      }

      if (global_count >= global_limit) {
        return false;
      }

      await transaction.put({
        [GLOBAL_COUNTER]: global_count + 1,
        [email_hash]: address_count + 1,
      });
      return true;
    });
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
