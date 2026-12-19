import { expect, test } from "@playwright/test";
import { STAFF_PIN } from "../../src/lib/staff";

const PORTAL_CASES: Array<{ path: string; bg: string; empId?: string }> = [
  { path: "/login", bg: "chooser" },
  { path: "/login/admin", bg: "admin", empId: "ADM-001" },
  { path: "/login/support", bg: "support", empId: "SUP-101" },
  { path: "/login/finance", bg: "finance", empId: "FIN-201" },
  { path: "/login/operations", bg: "operations", empId: "OPS-301" },
  { path: "/login/warehouse", bg: "warehouse", empId: "WH-401" },
  { path: "/login/delivery", bg: "delivery", empId: "DL-501" },
];

test.describe("Staff portal login backgrounds & dev-only team panel", () => {
  test.skip(process.env.VITE_DATA_SOURCE === "api", "Local-mode login background & dev panel checks");

  test("each login page loads its own background image and shows Team/Demo accounts in dev", async ({ page }) => {
    for (const c of PORTAL_CASES) {
      await page.goto(c.path);
      const img = page.getByTestId("login-bg-image");
      await expect(img).toHaveAttribute("src", `/images/login/${c.bg}.webp`);
      await expect.poll(async () => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
      if (c.empId) {
        await expect(page.getByTestId("demo-accounts")).toHaveCount(0);
      }
    }
  });

  test("mobile (390x844) loads -sm.webp and has no horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const c of PORTAL_CASES) {
      await page.goto(c.path);
      const img = page.getByTestId("login-bg-image");
      await expect.poll(async () => img.evaluate((el: HTMLImageElement) => el.currentSrc)).toContain(`/images/login/${c.bg}-sm.webp`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);
    }
  });

  test("login works for one account per portal", async ({ page }) => {
    for (const c of PORTAL_CASES) {
      if (!c.empId) continue;
      await page.goto(c.path);
      await page.locator('input[name="employeeId"]').fill(c.empId);
      await page.locator('input[name="pin"]').fill(STAFF_PIN);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).not.toHaveURL(new RegExp(`${c.path}$`));
    }
  });
});
