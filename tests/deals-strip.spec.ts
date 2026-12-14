import { test, expect } from "@playwright/test";
import fs from "fs";

// "Deals ending soon" on /shop: heading + countdown on the left, category filters and
// four arch-shaped deal cards (one per department) on the right.
test.describe("Deals Ending Soon section", () => {
  test.beforeAll(() => {
    fs.mkdirSync("test-results/screenshots", { recursive: true });
  });

  test("Desktop (1440x900): heading, filters, 4 deal cards, wishlist and add to cart", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shop", { waitUntil: "networkidle" });

    const section = page.locator("#deals");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    await expect(section.locator("h2")).toContainText("Deals");
    await expect(section.locator("h2")).toContainText("ending soon");

    // Category filters
    for (const label of ["All", "Food & Groceries", "Fashion", "Electronics", "Beauty & Personal Care"]) {
      await expect(section.getByRole("button", { name: label, exact: true })).toBeVisible();
    }

    // One deal per department, all in view with a readable title and price
    const cards = section.getByTestId("deal-card");
    await expect(cards).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      const card = cards.nth(i);
      await expect(card).toBeVisible();
      await expect(card.locator("h3")).toBeVisible();
      expect(((await card.locator("h3").textContent()) ?? "").trim().length).toBeGreaterThan(3);
      await expect(card.locator("img").first()).toBeVisible();
      await expect(card.getByRole("button", { name: /wishlist/i })).toBeVisible();
      const add = card.getByRole("button", { name: "Add to cart" });
      await expect(add).toBeVisible();
      expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    }

    // Filtering shows only that department, "All" restores
    await section.getByRole("button", { name: "Electronics", exact: true }).click();
    await expect(cards).toHaveCount(1);
    await section.getByRole("button", { name: "All", exact: true }).click();
    await expect(cards).toHaveCount(4);

    // Add to cart gives feedback
    await cards.first().getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();

    await section.screenshot({ path: "test-results/screenshots/deals-desktop.png" });
  });

  test("Tablet (768x1024): cards visible and no page horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/shop", { waitUntil: "networkidle" });
    const section = page.locator("#deals");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    await expect(section.getByTestId("deal-card").first()).toBeVisible();
    await section.screenshot({ path: "test-results/screenshots/deals-tablet.png" });
  });

  test("Mobile (390x844): touch-size buttons and no page overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shop", { waitUntil: "networkidle" });
    const section = page.locator("#deals");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    const btn = section.getByTestId("deal-card").first().getByRole("button", { name: "Add to cart" });
    await btn.scrollIntoViewIfNeeded();
    expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await section.screenshot({ path: "test-results/screenshots/deals-mobile.png" });
  });
});
