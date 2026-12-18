import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { STAFF_PIN } from "../../src/lib/staff";

const SCREENSHOT_DIR = path.join(process.cwd(), "test-results", "portal-screenshots");

async function loginRole(page: Page, portal: string, employeeId: string) {
  await page.goto(`/login/${portal}`);
  await page.locator('input[name="employeeId"]').fill(employeeId);
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function verifySidebarLinks(page: Page, roleTag: string, saveScreenshots = false) {
  const errors: string[] = [];
  const onPageError = (err: Error) => errors.push(err.message);
  page.on("pageerror", onPageError);

  const navLinks = page.locator("aside a[href]");
  await navLinks.first().waitFor({ state: "attached", timeout: 10000 });
  const hrefs = await navLinks.evaluateAll((els) =>
    Array.from(
      new Set(
        els
          .map((el) => el.getAttribute("href"))
          .filter((h): h is string => Boolean(h) && h !== "/help")
      )
    )
  );
  expect(hrefs.length).toBeGreaterThan(0);

  for (let i = 0; i < hrefs.length; i++) {
    const href = hrefs[i];
    const link = page.locator(`aside:visible a[href="${href}"]`).first();
    if (!(await link.isVisible())) {
      // Expand collapsed accordion parent if needed
      const parentBtn = link.locator("xpath=ancestor::div[contains(@class,'space-y')]/preceding-sibling::button").first();
      if (await parentBtn.isVisible().catch(() => false)) {
        await parentBtn.click();
      }
    }
    if (await link.isVisible().catch(() => false)) {
      await link.click({ timeout: 10000 }).catch(async () => {
        await page.goto(href);
      });
    } else {
      await page.goto(href);
    }
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await expect(page.locator("body")).not.toContainText(/This page took a wrong turn/i);
    await expect(page.locator("h1").first()).toBeVisible({ timeout: 5000 });
    if (saveScreenshots) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      const safeName = `${roleTag}-${String(i + 1).padStart(2, "0")}-${href.replace(/[^a-z0-9]+/gi, "_")}.png`;
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, safeName), fullPage: false });
    }
  }

  // Deep-link + reload on the last visited sidebar page
  const lastHref = hrefs[hrefs.length - 1];
  await page.goto(lastHref);
  await page.reload();
  await expect(page).toHaveURL(new RegExp(lastHref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await expect(page.locator("h1").first()).toBeVisible();
  expect(errors).toEqual([]);
  page.off("pageerror", onPageError);
}

test.describe("Portal sidebar navigation & role-isolation checks", () => {
  test.skip(process.env.VITE_DATA_SOURCE === "api", "Local-mode navigation & screenshot sweep");

  test("Admin (ADM-001) & Catalogue Manager (ADM-002) sidebar navigation", async ({ page }) => {
    test.setTimeout(90_000);
    await loginRole(page, "admin", "ADM-001");
    await expect(page).toHaveURL(/\/admin$/);
    await verifySidebarLinks(page, "admin", true);

    await page.locator('button:has-text("Sign out"):visible').first().click({ timeout: 10000 });
    await loginRole(page, "admin", "ADM-002");
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator('aside a[href="/admin/users"]')).toHaveCount(0);
    await page.goto("/admin/users");
    await expect(page.locator("body")).toContainText(/access|don't have permission/i);
  });

  test("Operations (OPS-301), Finance (FIN-201), Support (SUP-101) sidebar navigation", async ({ page }) => {
    test.setTimeout(120_000);
    await loginRole(page, "operations", "OPS-301");
    await expect(page).toHaveURL(/\/portal$/);
    await verifySidebarLinks(page, "operations", true);

    await page.locator('button:has-text("Sign out"):visible').first().click({ timeout: 10000 });
    await loginRole(page, "finance", "FIN-201");
    await expect(page).toHaveURL(/\/portal\/payment-ledger$/);
    await verifySidebarLinks(page, "finance", true);

    await page.locator('button:has-text("Sign out"):visible').first().click({ timeout: 10000 });
    await loginRole(page, "support", "SUP-101");
    await expect(page).toHaveURL(/\/portal\/support$/);
    await verifySidebarLinks(page, "support", true);
  });

  test("Delivery Partner (DL-501) lands on Today's deliveries and navigates all sidebar pages", async ({ page }) => {
    test.setTimeout(90_000);
    await loginRole(page, "delivery", "DL-501");
    await expect(page).toHaveURL(/\/delivery-partner\/tasks$/);
    await verifySidebarLinks(page, "delivery", true);
  });

  test("Warehouse Manager (WH-401) & Floor Workers (Picker/Packer/QC/Inventory) navigation + isolation", async ({ page }) => {
    test.setTimeout(150_000);
    await loginRole(page, "warehouse", "WH-401");
    await expect(page).toHaveURL(/\/warehouse\/dashboard$/);
    await verifySidebarLinks(page, "warehouse-mgr", true);

    const workerCases: Array<{ id: string; home: string; forbidden: string }> = [
      { id: "WH-411", home: "/warehouse/worker/picker/new", forbidden: "/warehouse/inventory/adjustments" },
      { id: "WH-421", home: "/warehouse/worker/packer/to-pack", forbidden: "/warehouse/quality" },
      { id: "WH-431", home: "/warehouse/worker/quality-checker/queue", forbidden: "/warehouse/assignments" },
      { id: "WH-441", home: "/warehouse/worker/inventory-officer/receiving", forbidden: "/warehouse/assignments" },
    ];
    for (const wc of workerCases) {
      await page.locator('button:has-text("Sign out"):visible').first().click({ timeout: 10000 });
      await loginRole(page, "warehouse", wc.id);
      await expect(page).toHaveURL(new RegExp(`${wc.home}$`));
      await verifySidebarLinks(page, wc.id.toLowerCase(), true);
      await page.goto(wc.forbidden);
      await expect(page.locator("body")).toContainText(/access|don't have permission/i);
      await page.getByRole("link", { name: "Go to my home page" }).click();
      await expect(page).toHaveURL(new RegExp(`${wc.home}$`));
    }
  });
});
