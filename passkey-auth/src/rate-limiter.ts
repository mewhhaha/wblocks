import { DurableObject } from "cloudflare:workers";

const GLOBAL_COUNTER = "global";
const RETENTION_MS = 2 * 60_000;

export class PasskeyRateLimiter extends DurableObject<PasskeyEnv> {
  async check_global_limit(limit: number): Promise<boolean> {
    const alarm = await this.ctx.storage.getAlarm();

    if (alarm === null) {
      await this.ctx.storage.setAlarm(Date.now() + RETENTION_MS);
    }

    return await this.ctx.storage.transaction(async (transaction) => {
      let count = await transaction.get<number>(GLOBAL_COUNTER);

      if (count === undefined) {
        count = 0;
      }

      if (count >= limit) {
        return false;
      }

      await transaction.put(GLOBAL_COUNTER, count + 1);
      return true;
    });
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
