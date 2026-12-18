import fs from "node:fs";
import { chromium, type FullConfig } from "@playwright/test";
import { TOTP_STATE_FILE } from "./helpers/totp";

const IS_API_MODE = process.env.VITE_DATA_SOURCE === "api";

// Routes the suites open. Loading each once makes Vite finish dependency
// optimisation before any test runs; a cold dev server otherwise reloads
// mid-test and pages fail with "Failed to fetch dynamically imported module".
const WARM_ROUTES = [
  "/",
  "/shop",
  "/category/food",
  "/product/minimalist-niacinamide-serum-30ml",
  "/cart",
  "/checkout",
  "/account",
  "/orders",
  "/orders/warmup",
  "/wishlist",
];

async function assertE2eBackend(): Promise<void> {
  const res = await fetch("http://127.0.0.1:8000/api/v1/health");
  if (!res.ok) throw new Error(`Backend health check failed: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: { database?: string } };
  const db = body.data?.database;
  if (db !== "hypermart_e2e") {
    throw new Error(
      `api-mode e2e must run against hypermart_e2e, but the backend on :8000 uses ${JSON.stringify(db)}. ` +
        "Stop it and let Playwright start the backend (npm run backend:e2e)."
    );
  }
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  if (IS_API_MODE) {
    await assertE2eBackend();
    // The database was just reset, so any remembered authenticator secret is stale.
    fs.rmSync(TOTP_STATE_FILE, { force: true });
  }

  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3000";
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Two passes: the first triggers optimisation, the second confirms every
    // route now loads from the optimised bundle.
    for (let pass = 0; pass < 2; pass += 1) {
      for (const route of WARM_ROUTES) {
        await page.goto(new URL(route, baseURL).toString(), { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
}
