import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";

// Playwright owns both servers and never reuses one: a backend left running on the dev
// database (hypermart) would make the run meaningless. If port 8000 or 3000 is busy the run
// fails instead.
const apiBackend = {
  command: "npm run e2e:db:reset && npm run backend:e2e",
  url: "http://127.0.0.1:8000/api/v1/health",
  reuseExistingServer: false,
  timeout: 180_000,
  stdout: "ignore" as const,
  stderr: "pipe" as const,
};

// A production build served by a small preview script (which proxies /api like the dev
// server). A cold dev server transforms modules on demand and can fail a page with "Failed to
// fetch dynamically imported module"; a build cannot.
// The build runs in its own mode (`--mode e2e`). Only that mode may contain VITE_DEV_PAYMENT_SIM,
// which keeps the mock-payment buttons the suite clicks (the backend endpoint behind them only
// exists in development). A normal production build refuses the flag (see vite.config.ts).
const apiFrontend = {
  command: "npm run build -- --mode e2e && node scripts/e2e-preview.mjs",
  url: BASE_URL,
  reuseExistingServer: false,
  timeout: 240_000,
  stdout: "pipe" as const,
  stderr: "pipe" as const,
  env: { ...process.env, VITE_DEV_PAYMENT_SIM: "true" } as Record<string, string>,
};

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 30000,
  expect: {
    timeout: 5000,
  },
  globalSetup: "./tests/e2e/global-setup.ts",
  webServer: [apiBackend, apiFrontend],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
