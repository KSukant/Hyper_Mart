import { expect, test } from "@playwright/test";
import { IS_API_MODE, staffApi } from "./helpers/api";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

test("Tier 2 staff first login with temp password -> forced change -> lands in portal", async ({
  page,
  playwright,
}) => {
  test.setTimeout(90_000);
  const empId = `OPS-${String(Date.now()).slice(-3)}`;
  const tempSecret = "TempOps#2026Z";
  const newSecret = "StrongOpsPass2026";

  // Admin creates a fresh Tier 2 staff account with a temporary password (mustChangeSecret=true)
  const adm = await staffApi(playwright, "ADM-001", "admin");
  await adm.post("/admin/staff", {
    employeeId: empId,
    name: "E2E Temp Ops",
    portal: "operations",
    roleCode: "operations_manager",
    warehouseCode: "wh-cbe-01",
    initialSecret: tempSecret,
  });
  await adm.ctx.dispose();

  await page.goto("/login/operations", { waitUntil: "domcontentloaded" });
  // Team accounts list must not be shown
  await expect(page.getByTestId("demo-accounts")).toHaveCount(0);

  await page.locator('input[name="employeeId"]').fill(empId);
  await page.locator('input[name="pin"]').fill(tempSecret);
  await page.getByRole("button", { name: /^Sign in$/i }).click();

  await expect(page.getByTestId("password-change-step")).toBeVisible({ timeout: 15_000 });
  await page.locator('input[name="newSecret"]').fill(newSecret);
  await page.locator('input[name="confirmSecret"]').fill(newSecret);
  await page.getByRole("button", { name: /^Sign in$/i }).click();

  await expect(page).toHaveURL(/\/portal/, { timeout: 15_000 });
});
