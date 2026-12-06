import { defineConfig } from "@playwright/test";

// Smoke tests for the supervisor demo path. They assume the Go API and
// the Next.js app are already running (e.g. via `make run` from the repo
// root: API on :8080 with FACTORY_ALLOWED_ORIGIN=http://localhost:3000,
// web on :3000). Keeping server lifecycle out of the config avoids hiding
// startup failures behind Playwright timeouts.
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  retries: 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  },
});
