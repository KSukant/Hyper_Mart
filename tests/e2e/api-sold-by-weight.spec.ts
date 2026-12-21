import { expect, test } from "@playwright/test";
import { API_BASE, IS_API_MODE, nextPhone } from "./helpers/api";

test.skip(!IS_API_MODE, "Runs in API mode only");

test("choose 1.5 kg on tomatoes -> product page, cart, and checkout show same weight and amount", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const phone = nextPhone();

  await page.goto("/shop", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Sign in/i }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
  await page.locator("#signin-phone").fill(phone);
  await page.getByRole("button", { name: /Send OTP/i }).click();
  await expect(page.locator("#signin-otp")).toBeVisible({ timeout: 15_000 });

  const inbox = await request.get(`${API_BASE}/dev/otp-inbox?phone=${phone}`);
  expect(inbox.ok()).toBeTruthy();
  const code = ((await inbox.json()) as { data: { code: string } }).data.code;
  await page.locator("#signin-otp").fill(code);
  await page.getByRole("button", { name: /Verify & Sign in/i }).click();

  await expect(page.getByRole("heading", { name: /Create your account/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.locator("#signup-fullname").fill("Weight E2E Shopper");
  await page.locator("#signup-terms").check();
  await page.getByRole("button", { name: /Save & Continue/i }).click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });

  // Add 2 kg bananas so cart clears ₹99 minimum order for /checkout
  await page.goto("/product/robusta-bananas", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^2 kg\b/i }).click();
  await page.getByRole("button", { name: /add to cart/i }).first().click();

  await page.goto("/product/fresh-tomatoes", { waitUntil: "domcontentloaded" });
  const incBtn = page.getByRole("button", { name: "Increase weight by 250 g" }).first();
  await expect(incBtn).toBeVisible();
  await expect(page.getByRole("button", { name: "Increase quantity" })).toHaveCount(0);

  // Default is 1 kg; step +250 g twice -> 1.5 kg
  await incBtn.click();
  await incBtn.click();
  await expect(page.getByText("1.5 kg").first()).toBeVisible();

  const estMatch = await page
    .locator("text=/Estimated Total:\\s*₹\\s*[\\d,]+/")
    .first()
    .innerText();
  const pdpAmount = estMatch.match(/₹\s*([\d,]+)/)?.[1]?.replace(/,/g, "");
  expect(pdpAmount).toBeTruthy();

  const addPosted = page
    .waitForResponse((r) => r.url().includes("/api/v1/cart/items") && r.request().method() === "POST", { timeout: 8000 })
    .catch(() => null);
  await page.getByRole("button", { name: /add to cart/i }).first().click();
  await addPosted;
  await page.goto("/cart", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("1.5 kg").first()).toBeVisible();
  await expect(page.getByText(new RegExp(`est\\.\\s*₹\\s*${pdpAmount}`)).first()).toBeVisible();

  const cartItemsRow = await page.locator("dd").first().innerText();
  const cartItemsTotal = cartItemsRow.match(/₹\s*([\d,]+)/)?.[1]?.replace(/,/g, "");
  expect(cartItemsTotal).toBeTruthy();

  await page.goto("/checkout", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /Order summary/i })).toBeVisible();
  await expect(page.getByText(new RegExp(`₹\\s*${cartItemsTotal}`)).first()).toBeVisible();
});
