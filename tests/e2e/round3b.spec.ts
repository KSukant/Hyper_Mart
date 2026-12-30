import { expect, test } from "@playwright/test";
import { loginStaffUi } from "./helpers/api";

test.describe("Round 3B E2E Flows", () => {
  test("Services Hub -> Refurbished Store -> Home-made & Regional -> Maker page", async ({
    page,
  }) => {
    await page.goto("/services");
    await expect(page.getByText("Everything beyond the cart")).toBeVisible();

    await page.getByRole("link", { name: /Refurbished Electronics/i }).click();
    await expect(page).toHaveURL(/\/services\/refurbished/);
    await expect(page.getByText("Certified Refurbished Electronics")).toBeVisible();

    await page.goto("/food/home-made");
    await expect(page.getByText("Small-batch regional kitchens")).toBeVisible();
    const firstMakerLink = page.locator('a[href^="/makers/"]').first();
    if ((await firstMakerLink.count()) > 0) {
      await firstMakerLink.click();
      await expect(page).toHaveURL(/\/makers\//);
      await expect(page.getByText(/Products by/i)).toBeVisible();
    }
  });

  test("Warehouse Manager Mission Control & Staff Installation Desk", async ({ page }) => {
    await loginStaffUi(page, "warehouse", "WH-401");
    await page.goto("/portal/warehouse-readiness");
    await expect(page.getByText("Readiness & Dispatch Board")).toBeVisible();
    await expect(page.getByText("Dispatch Bay Map")).toBeVisible();

    await page.getByRole("link", { name: /Checklists & Bays/i }).click();
    await expect(page).toHaveURL(/\/admin\/warehouse-config/);
    await expect(page.getByText("Warehouse Readiness Configuration")).toBeVisible();

    await loginStaffUi(page, "support", "SUP-101");
    await page.goto("/support/installations");
    await expect(page.getByText("Brand Installation Desk")).toBeVisible();
  });
});
