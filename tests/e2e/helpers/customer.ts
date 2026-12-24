/** Storefront steps shared by the api-mode specs that need a real customer purchase. */
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { API_BASE } from "./api";

export async function loginCustomerUi(page: Page, request: APIRequestContext, phone: string) {
  await page.goto("/account");
  await page.getByPlaceholder("98400 00001").fill(phone);
  await page.getByRole("button", { name: /send code/i }).click();
  await expect(page.getByText(/enter the code/i)).toBeVisible();
  const inboxRes = await request.get(`${API_BASE}/dev/otp-inbox?phone=${phone}`);
  expect(inboxRes.ok()).toBeTruthy();
  const inboxJson = (await inboxRes.json()) as { data: { code: string } };
  await page.getByLabel(/6-digit code/i).fill(inboxJson.data.code);
  await page.getByRole("button", { name: /verify and continue/i }).click();
  await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();
  await page.evaluate(async () => {
    await fetch("/api/v1/auth/csrf", { credentials: "include" });
    const m = document.cookie.match(/(?:^|;\s*)hm_csrf=([^;]*)/);
    const csrf = m ? decodeURIComponent(m[1]) : "";
    await fetch("/api/v1/customer/profile", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ fullName: "E2E Customer", acceptTerms: true }),
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();
}

/** The product's own add button: the one paired with "Buy Now" (related cards have none). */
export function mainAddToCart(page: Page) {
  return page
    .locator("div", { has: page.getByRole("button", { name: /^Buy Now$/ }) })
    .last()
    .getByRole("button", { name: /^Add to Cart$/i });
}

export async function addProductToCart(page: Page, slug: string) {
  await page.goto(`/product/${slug}`);
  const addBtn = mainAddToCart(page);
  await expect(addBtn).toBeVisible({ timeout: 15_000 });
  const added = page
    .waitForResponse((r) => r.url().includes("/api/v1/cart/items") && r.request().method() === "POST", { timeout: 5000 })
    .catch(() => null);
  await addBtn.click();
  await added;
}

export async function fillCheckoutToPayment(page: Page, phone: string, pincode = "641004") {
  await page.goto("/checkout");
  await page.waitForURL(/\/checkout\/CS-/, { timeout: 15_000 });
  await expect(page.locator("body")).toContainText(/Order summary/i, { timeout: 15_000 });

  const whereSection = page.locator("section").filter({ hasText: "Where" }).first();
  const addNewAddrBtn = whereSection.getByRole("button", { name: /\+ Add a new address/i });
  if (await addNewAddrBtn.isVisible().catch(() => false)) {
    const existingPin = whereSection.getByText(pincode).first();
    if (!(await existingPin.isVisible().catch(() => false))) {
      await addNewAddrBtn.click();
      await whereSection.getByPlaceholder("6-digit Coimbatore pincode").fill(pincode);
      await expect(whereSection.getByText(/Delivers to/i)).toBeVisible({ timeout: 10_000 });
      await whereSection.getByPlaceholder("Recipient name").fill("E2E Customer");
      await whereSection.getByPlaceholder("10-digit phone").fill(phone);
      await whereSection.getByPlaceholder("House / Flat / Street").fill("42 Race Course Road");
      await whereSection.getByRole("button", { name: /Deliver here/i }).click();
    } else {
      await existingPin.click();
    }
  }

  const whenSection = page.locator("section").filter({ hasText: "When" }).first();
  const tomorrowBtn = whenSection.getByRole("button", { name: "Tomorrow" });
  const payReadyBtn = page.getByRole("button", { name: /Pay ₹|Place order/i }).first();
  if (!(await payReadyBtn.isVisible().catch(() => false))) {
    await tomorrowBtn.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined);
    if (await tomorrowBtn.isVisible().catch(() => false)) {
      await tomorrowBtn.click();
      const slotBtn = whenSection.locator("button:not([disabled])").filter({ hasText: /AM|PM/i }).first();
      await expect(slotBtn).toBeVisible({ timeout: 10_000 });
      await slotBtn.click();
      await expect(page.getByRole("button", { name: /Choose a delivery slot/i })).toHaveCount(0, {
        timeout: 10_000,
      });
    }
  }
  const choosePayBtn = page.getByRole("button", { name: /Choose a payment method/i }).first();
  if (await choosePayBtn.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: /^UPI/i }).first().click();
    await ackReturnRules(page);
    await expect(payReadyBtn).toBeEnabled({ timeout: 10_000 });
  }
  await ackReturnRules(page);
}

/** Round 2: items with special return rules need the "I understand" box ticked before paying. */
export async function ackReturnRules(page: Page) {
  const box = page.getByRole("checkbox", { name: /I understand the return rules/i });
  if (await box.isVisible({ timeout: 1500 }).catch(() => false)) {
    if (!(await box.isChecked())) {
      // The box follows the saved checkout session, so it ticks after the server answers.
      await box.click();
      await expect(box).toBeChecked({ timeout: 10_000 });
    }
  }
}

export async function addProductAndFillCheckoutToPayment(
  page: Page,
  phone: string,
  slug = "minimalist-niacinamide-serum-30ml",
  pincode = "641004",
) {
  await addProductToCart(page, slug);
  await fillCheckoutToPayment(page, phone, pincode);
}

export async function placeCheckoutExpectingOrder(page: Page): Promise<string> {
  await ackReturnRules(page);
  const payBtn = page.getByRole("button", { name: /Pay ₹|Place order · Cash/i }).first();
  await expect(payBtn).toBeEnabled({ timeout: 15_000 });
  await payBtn.click();
  const body = page.locator("body");
  await expect(body).toContainText(/HM-\d{6}-\d{4}|Price updated|Simulate success/i, { timeout: 15_000 });
  if (/Price updated/i.test(await body.innerText())) {
    await page.getByRole("button", { name: /Confirm & pay/i }).click();
    await expect(body).toContainText(/HM-\d{6}-\d{4}|Simulate success/i, { timeout: 15_000 });
  }
  if (/Simulate success/i.test(await body.innerText())) {
    await page.getByRole("button", { name: /Simulate success/i }).click();
    await expect(body).toContainText(/HM-\d{6}-\d{4}/i, { timeout: 15_000 });
  }
  const match = (await body.innerText()).match(/HM-\d{6}-\d{4}/i);
  return match ? match[0] : "";
}
