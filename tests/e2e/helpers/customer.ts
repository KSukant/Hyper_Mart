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
