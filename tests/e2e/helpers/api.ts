/**
 * Helpers shared by the api-mode specs (backend on hypermart_e2e).
 * Credentials come from backend/.env and are never printed.
 */
import fs from "node:fs";
import path from "node:path";
import { hasTotpSecret, nextTotpCode, rememberTotpSecret } from "./totp";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const IS_API_MODE = true;
export const API_BASE = "http://127.0.0.1:8000/api/v1";
const WEB_ORIGIN = "http://localhost:3000";

export function readDevEnv(key: string, fallback: string): string {
  const envPath = path.join(process.cwd(), "backend", ".env");
  if (!fs.existsSync(envPath)) return fallback;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^${key}=(.*)$`));
    if (m) return m[1].replace(/^['"]|['"]$/g, "").trim();
  }
  return fallback;
}

const RUN_SEED = String(Date.now()).slice(-5);
let phoneSeq = 40;
/** A phone number no other test in this run has used (OTP cool-downs are per number). */
export function nextPhone(): string {
  phoneSeq += 1;
  return `9${RUN_SEED}${String(phoneSeq).padStart(4, "0")}`;
}

export type StaffPortalId = "operations" | "warehouse" | "delivery" | "admin" | "support" | "finance";

/** Tier 1 accounts also type an authenticator code. */
const TIER1 = new Set(["ADM-001", "FIN-201", "FIN-202"]);
export const needsTotp = (employeeId: string) => TIER1.has(employeeId);

const TIER3 = new Set(["WH-411", "WH-412", "WH-421", "WH-431", "WH-441", "DL-501"]);
export const isPinAccount = (employeeId: string) => TIER3.has(employeeId);
export const credentialFor = (employeeId: string) =>
  isPinAccount(employeeId) ? readDevEnv("DEV_STAFF_PIN", "") : readDevEnv("DEV_STAFF_PASSWORD", "");

/** Sign a staff member in through the real login screen. */
export async function loginStaffUi(page: Page, portal: StaffPortalId, employeeId: string) {
  await page.goto(`/login/${portal}`);
  if (await page.getByText("Unable to open this page").isVisible().catch(() => false)) await page.reload();
  await page.locator('input[name="employeeId"]').fill(employeeId);
  await page.locator('input[name="pin"]').fill(credentialFor(employeeId));
  const first = needsTotp(employeeId) && !hasTotpSecret(employeeId);
  const setupResponse = first
    ? page.waitForResponse((r) => r.url().includes("/auth/staff/totp/setup") && r.request().method() === "POST")
    : null;
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  if (needsTotp(employeeId)) {
    if (setupResponse) {
      const body = (await (await setupResponse).json()) as { data: { otpauthUri: string } };
      rememberTotpSecret(employeeId, body.data.otpauthUri);
    }
    await page.getByTestId("totp-step").waitFor({ timeout: 15_000 });
    await page.locator('input[name="totp"]').fill(await nextTotpCode(employeeId));
    await page.getByRole("button", { name: /^Sign in$/ }).click();
  }
  const chip = page.getByTestId("staff-chip").first();
  // A lazy page chunk can fail to load once under load ("Unable to open this page"); one reload fixes it.
  if (!(await chip.isVisible({ timeout: 10_000 }).catch(() => false))) {
    if (await page.getByText("Unable to open this page").isVisible().catch(() => false)) await page.reload();
  }
  await expect(chip).toBeVisible({ timeout: 20_000 });
}

/** Open a page; a lazy chunk that fails to load once under load is fixed by one reload. */
export async function gotoStable(page: Page, url: string) {
  await page.goto(url);
  for (let i = 0; i < 2; i += 1) {
    if (!(await page.getByText("Unable to open this page").isVisible({ timeout: 1500 }).catch(() => false))) return;
    await page.reload();
  }
}

/** A fresh browser context signed in as one staff member (each has its own cookie jar). */
export async function staffPage(
  browser: Browser,
  portal: StaffPortalId,
  employeeId: string,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await loginStaffUi(page, portal, employeeId);
  return { page, context };
}

async function csrfOf(ctx: APIRequestContext): Promise<string> {
  const st = await ctx.storageState();
  return st.cookies.find((c) => c.name === "hm_csrf")?.value ?? "";
}

/** Signed-in API client for staff set-up and assertions that the UI doesn't need to show. */
export async function staffApi(
  playwright: { request: { newContext: (opts?: Record<string, unknown>) => Promise<APIRequestContext> } },
  employeeId: string,
  portal: StaffPortalId,
) {
  const ctx = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:8000",
    extraHTTPHeaders: { Origin: WEB_ORIGIN },
  });
  await ctx.get("/api/v1/auth/csrf");
  const login = await ctx.post("/api/v1/auth/staff/login", {
    headers: { "X-CSRF-Token": await csrfOf(ctx) },
    data: { employeeId, credential: credentialFor(employeeId), portal },
  });
  expect(login.ok(), `staff login ${employeeId}`).toBeTruthy();
  if (needsTotp(employeeId)) {
    const state = (await login.json()).data as { totpSetupRequired?: boolean };
    const post = async (url: string, data: Record<string, unknown> = {}) =>
      ctx.post(`/api/v1${url}`, { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
    if (state.totpSetupRequired || !hasTotpSecret(employeeId)) {
      const setup = await post("/auth/staff/totp/setup");
      expect(setup.ok(), "totp setup").toBeTruthy();
      rememberTotpSecret(employeeId, (await setup.json()).data.otpauthUri);
      const confirm = await post("/auth/staff/totp/confirm", { code: await nextTotpCode(employeeId) });
      expect(confirm.ok(), "totp confirm").toBeTruthy();
    } else {
      const verify = await post("/auth/staff/totp/verify", { code: await nextTotpCode(employeeId) });
      expect(verify.ok(), "totp verify").toBeTruthy();
    }
  }
  const v1 = (u: string) => (u.startsWith("/api/") ? u : `/api/v1${u}`);
  const api = {
    ctx,
    async get(url: string) {
      const r = await ctx.get(v1(url));
      expect(r.ok(), `GET ${url} -> ${r.status()}`).toBeTruthy();
      return (await r.json()).data;
    },
    async post(url: string, data: Record<string, unknown> = {}) {
      const r = await ctx.post(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
      expect(r.ok(), `POST ${url} -> ${r.status()} ${await r.text()}`).toBeTruthy();
      return (await r.json()).data;
    },
    async put(url: string, data: Record<string, unknown> = {}) {
      const r = await ctx.put(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
      expect(r.ok(), `PUT ${url} -> ${r.status()} ${await r.text()}`).toBeTruthy();
      return (await r.json()).data;
    },
    async putRaw(url: string, data: Record<string, unknown> = {}) {
      return ctx.put(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
    },
    async patch(url: string, data: Record<string, unknown> = {}) {
      const r = await ctx.patch(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
      expect(r.ok(), `PATCH ${url} -> ${r.status()} ${await r.text()}`).toBeTruthy();
      return (await r.json()).data;
    },
    async del(url: string) {
      const r = await ctx.delete(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) } });
      expect(r.ok(), `DELETE ${url} -> ${r.status()}`).toBeTruthy();
      return (await r.json()).data;
    },
    async postRaw(url: string, data: Record<string, unknown> = {}) {
      return ctx.post(v1(url), { headers: { "X-CSRF-Token": await csrfOf(ctx) }, data });
    },
  };
  return api;
}

export interface SeededOrder {
  orderCode: string;
  phone: string;
  /** Customer's own API client (cookie jar), for reading the delivery code like the order page does. */
  customer: APIRequestContext;
  finalPayablePaise: number;
}

const SLOT_DATE = (offsetDays = 2) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

/**
 * A customer places an order through the real API (OTP login, cart, address, checkout).
 * Used where the test is about the staff side and the storefront is just the source of an order.
 */
export async function seedCustomerOrder(
  playwright: { request: { newContext: (opts?: Record<string, unknown>) => Promise<APIRequestContext> } },
  opts: { slug?: string; qty?: number; payment?: "cod" | "upi" } = {},
): Promise<SeededOrder> {
  const { slug = "minimalist-niacinamide-serum-30ml", qty = 1, payment = "cod" } = opts;
  const phone = nextPhone();
  // Through the web origin (as the browser does), so the cookie jar can move into a browser context.
  const ctx = await playwright.request.newContext({
    baseURL: WEB_ORIGIN,
    extraHTTPHeaders: { Origin: WEB_ORIGIN },
  });
  await ctx.get("/api/v1/auth/csrf");
  const post = async (url: string, data: Record<string, unknown>, extra: Record<string, string> = {}) => {
    const r = await ctx.post(url, { headers: { "X-CSRF-Token": await csrfOf(ctx), ...extra }, data });
    expect(r.ok(), `POST ${url} -> ${r.status()} ${await r.text()}`).toBeTruthy();
    return (await r.json()).data;
  };

  await post("/api/v1/auth/customer/otp/send", { phone });
  const inbox = await ctx.get(`/api/v1/dev/otp-inbox?phone=${phone}`, { headers: { "X-CSRF-Token": "" } });
  const code = (await inbox.json()).data.code;
  await post("/api/v1/auth/customer/otp/verify", { phone, code });
  const profRes = await ctx.patch("/api/v1/customer/profile", {
    headers: { "X-CSRF-Token": await csrfOf(ctx) },
    data: { fullName: "E2E Customer", acceptTerms: true },
  });
  expect(profRes.ok(), `PATCH /customer/profile -> ${profRes.status()}`).toBeTruthy();

  const listing = (await (await ctx.get("/api/v1/catalogue/products?limit=100")).json()).data.items as Array<{
    slug: string;
    defaultSkuCode?: string;
  }>;
  const skuCode = listing.find((p) => p.slug === slug)?.defaultSkuCode ?? "";
  expect(skuCode, `sku for ${slug}`).toBeTruthy();

  const availRes = await ctx.get(`/api/v1/inventory/availability?skuCode=${encodeURIComponent(skuCode)}`);
  const availJson = availRes.ok() ? ((await availRes.json()) as { data?: { available?: number; items?: Array<{ skuCode?: string; available?: number }> } }) : null;
  const availItem = availJson?.data?.items?.find((i) => i.skuCode === skuCode);
  const availQty = availItem?.available ?? availJson?.data?.available ?? 0;
  if (availQty < qty + 5) {
    const wh = await staffApi(playwright, "WH-441", "warehouse");
    const expiryDate = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
    await wh.post("/inventory/receive", {
      warehouseCode: "wh-cbe-01",
      referenceCode: `RCV-TOPUP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      lines: [{ skuCode, qty: 30, batchNo: `BATCH-TOPUP-${Date.now()}`, expiryDate }],
    });
    await wh.ctx.dispose();
  }

  const addr = await post("/api/v1/customer/addresses", {
    label: "Home",
    recipientName: "E2E Customer",
    phone,
    line1: "42 Race Course Road",
    area: "Race Course",
    city: "Coimbatore",
    pincode: "641004",
    isDefault: true,
  });
  const slotDate = SLOT_DATE();
  const slots = await (await ctx.get(`/api/v1/locations/slots?pincode=641004&date=${slotDate}`)).json();
  const slot = (slots.data.items ?? slots.data.slots)[0];
  await post("/api/v1/cart/items", { skuCode, qty, pincode: "641004" });
  const order = await post(
    "/api/v1/checkout",
    {
      addressId: addr.id,
      slotDate,
      slotCode: slot.slotCode ?? slot.code ?? slot.id,
      paymentMethod: payment,
      substitutionPref: "cancel_item",
    },
    { "Idempotency-Key": `e2e-${phone}-${Date.now()}` },
  );
  const detail = await (await ctx.get(`/api/v1/orders/${order.orderCode}`)).json();
  return {
    orderCode: order.orderCode,
    phone,
    customer: ctx,
    finalPayablePaise: detail.data.pricing?.finalPayablePaise ?? detail.data.finalPayablePaise,
  };
}
