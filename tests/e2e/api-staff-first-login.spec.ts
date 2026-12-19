import { expect, test } from "@playwright/test";
import { IS_API_MODE, staffApi } from "./helpers/api";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

test("Tier 2 staff first login with temp password -> forced change -> lands in portal", async ({
  page,
  playwright,
}) => {
  test.setTimeout(90_000);
  const tempSecret = "TempOps#2026Z";
  const newSecret = "StrongOpsPass2026";

  // Admin resets OPS-301's password so mustChangeSecret=true
  const adm = await staffApi(playwright, "ADM-001", "admin");
  await adm.post("/admin/staff/OPS-301/reset-secret", {
    newSecret: tempSecret,
    reason: "E2E forced change test",
  });
  await adm.ctx.dispose();

  await page.goto("/login/operations", { waitUntil: "domcontentloaded" });
  // Team accounts list must not be shown
  await expect(page.getByTestId("demo-accounts")).toHaveCount(0);

  await page.locator('input[name="employeeId"]').fill("OPS-301");
  await page.locator('input[name="pin"]').fill(tempSecret);
  await page.getByRole("button", { name: /^Sign in$/i }).click();

  await expect(page.getByTestId("password-change-step")).toBeVisible({ timeout: 15_000 });
  await page.locator('input[name="newSecret"]').fill(newSecret);
  await page.locator('input[name="confirmSecret"]').fill(newSecret);
  await page.getByRole("button", { name: /^Sign in$/i }).click();

  await expect(page).toHaveURL(/\/portal/, { timeout: 15_000 });
});
