import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "tests/**/*.test.{ts,mjs}"],
    testTimeout: 15000,
    hookTimeout: 30000,
  },
})
