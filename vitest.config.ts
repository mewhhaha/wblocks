import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [
      "**/*.harness.test.ts",
      "**/*.integration.test.ts",
    ],
    include: [
      "typeclasses/test/**/*.test.ts",
      "nano-protocol/test/**/*.test.ts",
      "nano-receipts/test/**/*.test.ts",
      "nano-observer/test/**/*.test.ts",
      "identity/test/**/*.test.ts",
      "email-auth/test/**/*.test.ts",
      "passkey-auth/test/**/*.test.ts",
      "examples/react-app/test/**/*.test.ts",
    ],
  },
});
