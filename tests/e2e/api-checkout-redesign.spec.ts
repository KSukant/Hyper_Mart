import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const IS_API_MODE = process.env.VITE_DATA_SOURCE === "api";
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
  await expect(page.getByRole("heading", { name: /Where should we deliver\?/i })).toBeVisible({
    timeout: 15_000,
  });

  await page.locator('input[name="name"]').fill(name);
  await page.locator('input[name="tel"]').fill(phone);
  await page.locator('input[name="address-line1"]').fill("45 Avinashi Road");
  await page.locator('input[name="address-level2"]').fill("Peelamedu");
  await page.locator('input[name="postal-code"]').fill("641004");
  await page.getByRole("button", { name: /Continue to delivery/i }).click();

  await expect(page.getByRole("heading", { name: /Choose delivery slots/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.locator("button:has(svg)").filter({ hasText: /AM|PM/i }).first().click();
  const installBtn = page.getByRole("button", { name: /Next day 9 AM/i });
  if (await installBtn.isVisible().catch(() => false)) {
    await installBtn.click();
  }
  await page.getByRole("button", { name: /Continue to review/i }).click();

  await expect(page.getByRole("heading", { name: /Review your order/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: /Continue to payment/i }).first().click();
  await expect(page.getByRole("heading", { name: /How would you like to pay\?/i })).toBeVisible({
    timeout: 15_000,
  });
}

test.describe.serial("Checkout redesign & sign-in popup (API mode)", () => {
  test("1. Guest clicks Add to cart -> sign-in popup -> OTP -> signed in, name in header, item in server cart", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();

    await page.goto("/category/food", { waitUntil: "domcontentloaded" });
    const addBtn = page.getByRole("button", { name: /Add to Cart/i }).first();
    await expect(addBtn).toBeVisible({ timeout: 20_000 });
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
    await expect(page.getByRole("heading", { name: /Where should we deliver\?/i })).toBeVisible({
      timeout: 15_000,
    });

    // Cannot proceed to Delivery or Review without valid address
    await page.getByRole("button", { name: /Continue to delivery/i }).click();
    await expect(page.getByText(/Enter the recipient's name/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Where should we deliver\?/i })).toBeVisible();

    // Fill valid address & proceed to Delivery
    await page.locator('input[name="name"]').fill("Ananya Test");
    await page.locator('input[name="tel"]').fill(phone);
    await page.locator('input[name="address-line1"]').fill("12 Cross Cut Road");
    await page.locator('input[name="address-level2"]').fill("Gandhipuram");
    await page.locator('input[name="postal-code"]').fill("641004");
    await page.getByRole("button", { name: /Continue to delivery/i }).click();

    await expect(page.getByRole("heading", { name: /Choose delivery slots/i })).toBeVisible({
      timeout: 15_000,
    });

    // Cannot proceed to Review without selecting a slot
    await page.getByRole("button", { name: /Continue to review/i }).click();
    await expect(page.getByText(/Choose a delivery slot to continue/i).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: /Choose delivery slots/i })).toBeVisible();
  });

  test("3. Full COD order through new checkout -> confirmation page shows order code, slot, and delivery code", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();
    await addItemAndReachPayment(page, request, phone, "Karthik COD");

    await page.getByRole("radio", { name: /Cash on delivery/i }).click();
    await page.getByRole("button", { name: /Place.*order|Pay ₹/i }).first().click();

    await expect(page).toHaveURL(/\/checkout\/confirmation\/HM-/, { timeout: 20_000 });
    await expect(page.getByTestId("confirmation-order-code")).toContainText(/^HM-/);
    await expect(page.getByTestId("confirmation-slot")).toBeVisible();
    await expect(page.getByTestId("confirmation-delivery-code")).toBeVisible();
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

    await page.getByRole("button", { name: /Pay ₹/i }).first().click();
    await expect(page.getByText(/Payment is pending confirmation/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: /View order HM-/i })).toBeVisible();

    await page.getByRole("button", { name: /Simulate Payment Success/i }).click();
    await expect(page).toHaveURL(/\/checkout\/confirmation\/HM-/, { timeout: 20_000 });
    await expect(page.getByTestId("confirmation-order-code")).toContainText(/^HM-/);
  });

  test("6. Online mock payment failure -> retry works -> confirmation page", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const phone = nextPhone();
    await addItemAndReachPayment(page, request, phone, "Rohan Retry");

    await page.getByRole("button", { name: /Pay ₹/i }).first().click();
    await expect(page.getByText(/Payment is pending confirmation/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Simulate Payment Failure/i }).click();
    await expect(page.getByText(/Payment Error/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /Retry Payment/i }).first().click();
    await expect(page.getByText(/Payment is pending confirmation/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /Simulate Payment Success/i }).click();
    await expect(page).toHaveURL(/\/checkout\/confirmation\/HM-/, { timeout: 20_000 });
    await expect(page.getByTestId("confirmation-order-code")).toContainText(/^HM-/);
  });
});
