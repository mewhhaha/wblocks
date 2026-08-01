import path from "node:path";
import {
  cloudflareTest,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(
        path.resolve("nano-receipts/migrations"),
      );

      return {
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations },
        },
        wrangler: {
          configPath: "nano-receipts/wrangler.jsonc",
        },
      };
    }),
  ],
  test: {
    include: ["nano-receipts/test/**/*.integration.test.ts"],
  },
});
