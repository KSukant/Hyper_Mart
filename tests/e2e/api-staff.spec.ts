import { expect, test } from "@playwright/test";
import {
  IS_API_MODE,
  credentialFor,
  loginStaffUi,
  seedCustomerOrder,
  staffApi,
  staffPage,
} from "./helpers/api";

test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

test.describe("staff portals on the backend: sign-in and guard", () => {
  test("operations manager signs in, survives a reload, and signs out", async ({ page }) => {
    await loginStaffUi(page, "operations", "OPS-301");
    await expect(page.getByTestId("staff-id")).toHaveText("OPS-301");
    await page.reload();
    await expect(page.getByTestId("staff-chip")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Sign out/i }).click();
    await expect(page).toHaveURL(/\/login\/operations/);
    await page.goto("/portal");
    await expect(page).toHaveURL(/\/login\//);
  });

  test("portal guard: picker can't open Operations, partner can't open Warehouse, 5 wrong PINs lock", async ({
    browser,
    page,
  }) => {
    // A picker is not let into the Operations portal, even by typing its address.
    const picker = await staffPage(browser, "warehouse", "WH-411");
    await picker.page.goto("/portal/orders");
    await expect(picker.page).not.toHaveURL(/\/portal\/orders$/);
    await expect(picker.page.getByTestId("staff-chip")).toHaveCount(0);
    await picker.context.close();

    const partner = await staffPage(browser, "delivery", "DL-501");
    await partner.page.goto("/warehouse/dashboard");
    await expect(partner.page).not.toHaveURL(/\/warehouse\/dashboard/);
    await partner.context.close();

    // Five wrong PINs lock the account, with the backend's message.
    await page.goto("/login/warehouse");
    const good = credentialFor("WH-412");
    const wrong = good === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      await page.locator('input[name="employeeId"]').fill("WH-412");
      await page.locator('input[name="pin"]').fill(wrong);
      await page.getByRole("button", { name: /^Sign in$/ }).click();
      await expect(page.getByRole("alert")).toBeVisible({ timeout: 10_000 });
    }
    await page.locator('input[name="pin"]').fill(good);
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await expect(page.getByRole("alert")).toContainText(/lock|too many|try again/i);
    await expect(page.getByTestId("staff-chip")).toHaveCount(0);
  });

  test("live sync: a customer order appears in the Operations queue without a reload", async ({
    browser,
    playwright,
  }) => {
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/orders");
    await expect(ops.page.getByTestId("staff-chip")).toBeVisible();
    const order = await seedCustomerOrder(playwright);
    await expect(ops.page.locator("body")).toContainText(order.orderCode, { timeout: 20_000 });
    await ops.context.close();
    void staffApi;
  });
});
