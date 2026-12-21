import { defineConfig } from "@playwright/test"
const localUrl = "http://127.0.0.1:8787"
export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: process.env.SMOKE_URL ?? localUrl,
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  ...(process.env.SMOKE_URL
    ? {}
    : {
        webServer: {
          command: "node scripts/dev-worker.mjs",
          url: `${localUrl}/health`,
          timeout: 30000,
        },
      }),
})
