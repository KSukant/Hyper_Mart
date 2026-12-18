import { expect, test } from "@playwright/test";
import { IS_API_MODE, seedCustomerOrder, staffApi, staffPage } from "./helpers/api";

test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

test.describe("admin portal on the backend", () => {
  test("1. ADM-001 signs in with password + authenticator code; dashboard shows backend KPIs and updates live", async ({
    browser,
    playwright,
  }) => {
    const admin = await staffPage(browser, "admin", "ADM-001");
    const { page } = admin;
    await expect(page.getByTestId("staff-id").first()).toHaveText("ADM-001");
    await page.goto("/admin");
    const totalCard = page.getByRole("link", { name: /Total Orders/ });
    const api = await staffApi(playwright, "ADM-001", "admin");
    const kpi = await api.get("/reports/dashboard");
    await expect(totalCard).toContainText(String(kpi.totalOrders));

    // A customer order arrives: the card moves without a reload.
    await seedCustomerOrder(playwright);
    await expect(totalCard).toContainText(String(kpi.totalOrders + 1), { timeout: 20_000 });

    // The session survives a reload.
    await page.reload();
    await expect(page.getByTestId("staff-chip").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("staff-id").first()).toHaveText("ADM-001");

    // "Sign out all sessions" ends it everywhere.
    await page.getByTestId("sign-out-all").first().click();
    await expect(page).toHaveURL(/\/login\/admin/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\//);
    await admin.context.close();
  });

  test("12. guard: operations and picker accounts cannot open the Admin portal", async ({ browser }) => {
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/admin");
    await expect(ops.page).not.toHaveURL(/\/admin$/);
    await expect(ops.page.getByRole("heading", { name: "Admin Business Hub" })).toHaveCount(0);
    await ops.context.close();

    const picker = await staffPage(browser, "warehouse", "WH-411");
    await picker.page.goto("/admin/users");
    await expect(picker.page).not.toHaveURL(/\/admin\/users/);
    await picker.context.close();
  });
});
