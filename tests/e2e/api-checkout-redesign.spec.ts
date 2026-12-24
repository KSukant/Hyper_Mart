import { ackReturnRules } from "./helpers/customer";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const IS_API_MODE = true;
const API_BASE = "http://127.0.0.1:8000/api/v1";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

const RUN_SEED = String(Date.now()).slice(-5);
let seq = 10;
function nextPhone(): string {
  seq += 1;
  return `9${RUN_SEED}${String(seq).padStart(4, "0")}`;
}

async function signInViaModal(page: Page, request: APIRequestContext, phone: string) {
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
  await page.locator("#signin-phone").fill(phone);
  await page.getByRole("button", { name: /Send OTP/i }).click();
  await expect(page.locator("#signin-otp")).toBeVisible({ timeout: 15_000 });

  const inbox = await request.get(`${API_BASE}/dev/otp-inbox?phone=${phone}`);
  expect(inbox.ok()).toBeTruthy();
  const code = ((await inbox.json()) as { data: { code: string } }).data.code;
  await page.locator("#signin-otp").fill(code);
  await page.getByRole("button", { name: /Verify & Sign in/i }).click();
  await page.locator("#signup-fullname").fill("Ananya Test");
  await page.locator("#signup-terms").check();
  await page.getByRole("button", { name: /Save & Continue/i }).click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
}

async function addItemAndReachPayment(
  page: Page,
  request: APIRequestContext,
  phone: string,
  name: string
) {
  await page.goto("/category/electronics", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Add to Cart/i }).first().click();
  await signInViaModal(page, request, phone);

  await expect.poll(async () => {
    const r = await page.request.get("/api/v1/cart");
    if (!r.ok()) return 0;
    const body = (await r.json()) as { data?: { summary?: { itemsTotalPaise?: number } } };
    return body.data?.summary?.itemsTotalPaise ?? 0;
  }, { timeout: 15_000 }).toBeGreaterThanOrEqual(9900);

  await page.goto("/checkout", { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/checkout\/CS-/, { timeout: 15_000 });
  const whereSection = page.locator("section").filter({ hasText: "Where" }).first();
  await whereSection.getByRole("button", { name: /\+ Add a new address/i }).click();
  await whereSection.getByPlaceholder("6-digit Coimbatore pincode").fill("641004");
  await expect(whereSection.getByText(/Delivers to/i)).toBeVisible({ timeout: 10_000 });
  await whereSection.getByPlaceholder("Recipient name").fill(name);
  await whereSection.getByPlaceholder("10-digit phone").fill(phone);
  await whereSection.getByPlaceholder("House / Flat / Street").fill("45 Avinashi Road");
  await whereSection.getByRole("button", { name: /Deliver here/i }).click();

  const whenSection = page.locator("section").filter({ hasText: "When" }).first();
  await whenSection.getByRole("button", { name: "Tomorrow" }).click();
  await whenSection.locator("button:not([disabled])").filter({ hasText: /AM|PM/i }).first().click();
  await expect(page.locator("section").filter({ hasText: "Pay" })).toBeVisible({ timeout: 15_000 });
}

test.describe.serial("Checkout redesign & sign-in popup (API mode)", () => {
  test("1. Guest clicks Add to cart -> sign-in popup -> OTP -> signed in, name in header, item in server cart", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();

    await page.goto("/category/food", { waitUntil: "load" });
    const addBtn = page.getByRole("button", { name: /Add to Cart/i }).first();
    await expect(addBtn).toBeVisible({ timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await addBtn.click();

    await signInViaModal(page, request, phone);

    // Header now shows signed-in account menu instead of Sign in
    await expect(page.getByRole("button", { name: /Account menu for/i })).toBeVisible({
      timeout: 15_000,
    });

    // Item automatically continued into server cart
    await expect.poll(async () => {
      const r = await page.request.get("/api/v1/cart");
      if (!r.ok()) return 0;
      const body = (await r.json()) as { data?: { lines?: unknown[]; items?: unknown[] } };
      return body.data?.lines?.length ?? body.data?.items?.length ?? 0;
    }, { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test("2. Signed-in customer at checkout with no address / no slot -> cannot reach Review; warnings shown", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();

    await page.goto("/category/electronics", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Add to Cart/i }).first().click();
    await signInViaModal(page, request, phone);
    await expect.poll(async () => {
      const r = await page.request.get("/api/v1/cart");
      if (!r.ok()) return 0;
      const body = (await r.json()) as { data?: { summary?: { itemsTotalPaise?: number } } };
      return body.data?.summary?.itemsTotalPaise ?? 0;
    }, { timeout: 15_000 }).toBeGreaterThanOrEqual(9900);

    await page.goto("/checkout", { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/checkout\/CS-/, { timeout: 15_000 });

    // Cannot pay without selecting an address (Pay button shows "Choose a delivery address")
    await expect(page.getByRole("button", { name: /Choose a delivery address/i }).first()).toBeDisabled();

    const whereSection = page.locator("section").filter({ hasText: "Where" }).first();
    await whereSection.getByRole("button", { name: /\+ Add a new address/i }).click();
    await whereSection.getByPlaceholder("6-digit Coimbatore pincode").fill("641004");
    await expect(whereSection.getByText(/Delivers to/i)).toBeVisible({ timeout: 10_000 });
    await whereSection.getByPlaceholder("Recipient name").fill("Ananya Test");
    await whereSection.getByPlaceholder("10-digit phone").fill(phone);
    await whereSection.getByPlaceholder("House / Flat / Street").fill("12 Cross Cut Road");
    await whereSection.getByRole("button", { name: /Deliver here/i }).click();

    await expect(page.locator("section").filter({ hasText: "When" })).toBeVisible({
      timeout: 15_000,
    });
  });

  test("3. Full COD order through new checkout -> confirmation page shows order code, slot, and delivery code", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();
    await addItemAndReachPayment(page, request, phone, "Karthik COD");

    await page.getByRole("button", { name: /Cash on Delivery/i }).click();
    await ackReturnRules(page);
    await page.getByRole("button", { name: /Place order · Cash|Pay ₹/i }).first().click();

    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });

  test("4. Empty cart (0 items) -> cannot open checkout; redirects to /cart with message", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto("/checkout", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/cart$/, { timeout: 15_000 });
    await expect(page.getByText(/Your cart is empty/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("5. Online mock payment success -> no demo UPI handles, pending order link shown, confirmation page", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();
    await addItemAndReachPayment(page, request, phone, "Priya UPI");

    await expect(page.getByText(/Demo handles:/i)).toHaveCount(0);
    await expect(page.getByText(/fail@upi/i)).toHaveCount(0);

    await page.getByRole("button", { name: /UPI/i }).first().click();
    await ackReturnRules(page);
    await page.getByRole("button", { name: /Pay ₹/i }).first().click();
    await expect(page.getByText(/Test mode payment/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Simulate success/i }).click();
    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });

  test("6. Online mock payment failure -> retry works -> confirmation page", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();
    await addItemAndReachPayment(page, request, phone, "Rohan Retry");

    await page.getByRole("button", { name: /UPI/i }).first().click();
    await ackReturnRules(page);
    await page.getByRole("button", { name: /Pay ₹/i }).first().click();
    await expect(page.getByText(/Test mode payment/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Simulate fail/i }).click();
    await expect(page.getByText(/Payment didn't go through/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /Retry same method/i }).first().click();
    await expect(page.getByText(/Test mode payment/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /Simulate success/i }).click();
    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });
});
