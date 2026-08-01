import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["passkey-auth/test/**/*.harness.test.ts"],
    testTimeout: 30_000,
  },
});
