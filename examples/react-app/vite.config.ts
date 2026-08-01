import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      configPath: "./wrangler.jsonc",
      persistState: { path: "../../.wrangler/example" },
      auxiliaryWorkers: [
        { configPath: "../../identity/wrangler.jsonc" },
        { configPath: "../../identity/email-issuer.wrangler.jsonc" },
        { configPath: "../../identity/passkey-issuer.wrangler.jsonc" },
        { configPath: "../../email-auth/wrangler.jsonc" },
        { configPath: "../../passkey-auth/wrangler.jsonc" },
      ],
    }),
  ],
});
