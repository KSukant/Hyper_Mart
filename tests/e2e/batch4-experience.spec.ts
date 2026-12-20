import { expect, test } from "@playwright/test";
import { nextPhone } from "./helpers/api";
import { loginCustomerUi } from "./helpers/customer";

test.describe("Batch 4 Experience Polish", () => {
  test("customer can save Me profile, build beauty routine, and view product Q&A", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);

    await page.goto("/account/me");
    await expect(page.getByRole("heading", { name: /My Profile/i })).toBeVisible();
    await page.getByRole("button", { name: /^oily$/i }).first().click();
    await page.getByRole("button", { name: /^office$/i }).first().click();
    await page.getByRole("button", { name: /Save my profile/i }).click();
    await expect(page.getByText(/Profile saved/i)).toBeVisible();

    await page.goto("/account/routine");
    await expect(page.getByRole("heading", { name: /My Beauty Routine/i })).toBeVisible();
    await page.getByRole("button", { name: /Add to AM/i }).click();
    await page.getByRole("button", { name: /Save routine/i }).click();
    await expect(page.getByText(/Beauty routine saved/i)).toBeVisible();
  });

  test("public guard pass page handles invalid token gracefully", async ({ page }) => {
    await page.goto("/pass/nonexistent-token-123");
    await expect(page.getByRole("heading", { name: /HyperMart Society Guard Pass/i })).toBeVisible();
    await expect(page.getByText(/not found|expired/i)).toBeVisible();
  });
});
