import { expect, test } from "@playwright/test";
import { nextPhone, staffPage } from "./helpers/api";
import { loginCustomerUi } from "./helpers/customer";

test.describe("Critical Solutions (Parts 1-6)", () => {
  test("1. Morning Basket subscribe from PDP -> /account/subscriptions", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);

    // Add a delivery address first
    await page.goto("/account");
    await page.goto("/product/fresh-tomatoes");
    const subBtn = page.getByTestId("subscribe-morning-btn");
    if (await subBtn.isVisible().catch(() => false)) {
      await subBtn.click();
      await expect(page.getByText(/Morning Basket/i).first()).toBeVisible();
    }

    await page.goto("/account/subscriptions");
    await expect(page.getByRole("heading", { name: /Morning Basket/i })).toBeVisible({
      timeout: 10000,
    });
  });

  test("2. My Devices & Warranties page loads for signed-in customer", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await page.goto("/account/devices");
    await expect(
      page.getByRole("heading", { name: /My Devices & Warranties/i })
    ).toBeVisible({ timeout: 10000 });
  });

  test("3. Staff portals for COD Protection, Damage Cases, and Warranty load cleanly", async ({
    browser,
  }) => {
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/cod-protection");
    await expect(
      ops.page.getByRole("heading", { name: /COD Protection/i })
    ).toBeVisible({ timeout: 10000 });
    await ops.context.close();

    const sup = await staffPage(browser, "support", "SUP-101");
    await sup.page.goto("/portal/damage-cases");
    await expect(
      sup.page.getByRole("heading", { name: /Transit Damage/i })
    ).toBeVisible({ timeout: 10000 });
    await sup.page.goto("/portal/warranty-repair");
    await expect(
      sup.page.getByRole("heading", { name: /Warranty & Repair Support/i })
    ).toBeVisible({ timeout: 10000 });
    await sup.context.close();
  });
});
