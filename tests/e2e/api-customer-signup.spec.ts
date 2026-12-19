import { expect, test } from "@playwright/test";
import { API_BASE, IS_API_MODE, nextPhone } from "./helpers/api";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

test("New phone -> OTP -> Create account -> name shown in header", async ({ page, request }) => {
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

  // First-time sign-up step
  await expect(page.getByRole("heading", { name: /Create your account/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.locator("#signup-fullname").fill("Kavya Menon");
  await page.locator("#signup-email").fill("kavya@example.com");
  await page.locator("#signup-terms").check();
  await page.getByRole("button", { name: /Save & Continue/i }).click();

  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /Account menu for Kavya/i })).toBeVisible({
    timeout: 15_000,
  });
});
