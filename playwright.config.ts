import { defineConfig, devices } from "@playwright/test";

const IS_API_MODE = process.env.VITE_DATA_SOURCE === "api";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";

// In api mode Playwright owns both servers and never reuses one: a backend left
// running on the dev database (hypermart) or a local-mode Vite server would make
// the run meaningless. If port 8000 or 3000 is busy the run fails instead.
const apiBackend = {
  command: "npm run e2e:db:reset && npm run backend:e2e",
  url: "http://127.0.0.1:8000/api/v1/health",
  reuseExistingServer: false,
  timeout: 180_000,
  stdout: "ignore" as const,
  stderr: "pipe" as const,
};

// Local mode: the dev server (globalSetup warms its routes first).
const localFrontend = {
  command: process.env.CI ? "npm run preview" : "npm run dev",
  url: BASE_URL,
  reuseExistingServer: !process.env.CI,
  timeout: 120_000,
};

// Api mode: a production build served by `vite preview` (which proxies /api like
// the dev server). A cold dev server transforms modules on demand and can fail a
// page with "Failed to fetch dynamically imported module"; a build cannot.
// VITE_DEV_PAYMENT_SIM keeps the mock-payment buttons the suite clicks; the
// backend endpoint behind them only exists in development.
const apiFrontend = {
  command: "npm run build && npm run preview",
  url: BASE_URL,
  reuseExistingServer: false,
  timeout: 240_000,
  env: { ...process.env, VITE_DATA_SOURCE: "api", VITE_DEV_PAYMENT_SIM: "true" } as Record<string, string>,
};

export default defineConfig({
  testDir: "./tests",
  timeout: 30000,
  expect: {
    timeout: 5000,
  },
  globalSetup: "./tests/e2e/global-setup.ts",
  webServer: IS_API_MODE ? [apiBackend, apiFrontend] : localFrontend,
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
