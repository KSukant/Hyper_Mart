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
  await expect(page.locator("body")).toContainText(/Order summary/i);
  const fullName = page.getByLabel(/Full name/i);
  if (await fullName.isVisible()) {
    await fullName.fill("E2E Customer");
    await page.getByLabel(/Mobile number/i).fill(phone);
    await page.getByLabel(/House \/ flat and building/i).fill("42 Race Course Road");
    await page.getByLabel(/Area/i).fill("Race Course");
    const pin = page.getByLabel(/Pincode/i);
    if ((await pin.inputValue()) !== pincode) await pin.fill(pincode);
  }
  await page.getByRole("button", { name: /Continue to delivery/i }).first().click();
  const nextDayBtn = page.locator("button").filter({ hasText: /Dec|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov/ }).first();
  if (await nextDayBtn.isVisible().catch(() => false)) {
    await nextDayBtn.click();
  }
  const slotBtn = page.getByRole("button", { name: /9 AM – 11 AM|7 PM – 9 PM|5 PM – 7 PM/i }).first();
  await expect(slotBtn).toBeVisible({ timeout: 10_000 });
  await slotBtn.click();
  await page.getByRole("button", { name: /Continue to review/i }).first().click();
  await page.getByRole("button", { name: /Continue to payment/i }).first().click();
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
  const payBtn = page.getByRole("button", { name: /Pay ₹/i }).first();
  await expect(payBtn).toBeEnabled();
  await payBtn.click();
  const body = page.locator("body");
  await expect(body).toContainText(/HM-\d{6}-\d{4}|Price updated to|Simulate Payment/i, { timeout: 15_000 });
  if (/Price updated to/i.test(await body.innerText())) {
    await payBtn.click();
    await expect(body).toContainText(/HM-\d{6}-\d{4}|Simulate Payment/i, { timeout: 15_000 });
  }
  const match = (await body.innerText()).match(/HM-\d{6}-\d{4}/i);
  return match ? match[0] : "";
}
