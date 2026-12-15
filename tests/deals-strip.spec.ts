import { test, expect } from "@playwright/test";
import fs from "fs";
import { DEAL_SPOTLIGHT_SLOTS } from "../src/components/home/deals/dealsData";
import { getProductById } from "../src/lib/catalog";
import { getPrice } from "../src/lib/pricing";
import { formatINR } from "../src/lib/format";

test.describe("Deals Ending Soon section", () => {
  test.beforeAll(() => {
    fs.mkdirSync("test-results/screenshots", { recursive: true });
  });

  test("Desktop (1440x900): layout, live catalogue prices, filters & add to cart", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shop", { waitUntil: "networkidle" });

    const section = page.locator("#deals");
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);

    // 1. Header & countdown elements
    await expect(section.locator("text=FOUR DEPARTMENTS • ONE CART")).toBeVisible();
    await expect(section.locator("h2:has-text('Deals')")).toBeVisible();
    await expect(section.locator("text=Deals end in")).toBeVisible();

    // 2. Category filter pills (All + 4 domains)
    const filterButtons = section.locator("button[aria-pressed]");
    await expect(filterButtons).toHaveCount(5);

    // 3. 4 Arch Deal Showcase cards
    const cards = section.locator("div.rounded-b-3xl:has(h3)");
    await expect(cards).toHaveCount(DEAL_SPOTLIGHT_SLOTS.length);

    // 4. Verify each card displays stage image, wishlist, title, live catalogue price & CTA
    for (let i = 0; i < DEAL_SPOTLIGHT_SLOTS.length; i++) {
      const slot = DEAL_SPOTLIGHT_SLOTS[i];
      const product = getProductById(slot.productId)!;
      const livePrice = getPrice(product, "cbe", false, Date.now());
      const expectedFormatted = formatINR(livePrice.finalPrice);

      const card = cards.nth(i);
      await expect(card).toBeVisible();

      const img = card.locator("img");
      await expect(img).toBeVisible();
      const imgBox = await img.boundingBox();
      expect(imgBox).not.toBeNull();
      expect(imgBox!.width).toBeGreaterThanOrEqual(160);
      expect(imgBox!.height).toBeGreaterThanOrEqual(160);

      const wishBtn = card.locator("button[aria-label*='wishlist']");
      await expect(wishBtn).toBeVisible();

      const title = card.locator("h3");
      await expect(title).toBeVisible();
      await expect(title).toContainText(product.name);

      // Verify live catalogue price matches src/lib/catalog + src/lib/pricing
      await expect(card).toContainText(expectedFormatted);

      const addBtn = card.locator("button:has-text('Add to cart')");
      await expect(addBtn).toBeVisible();
      const btnBox = await addBtn.boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox!.height).toBeGreaterThanOrEqual(36);
    }

    // 5. Category filter reduces to domain card & "All" restores 4
    await section.locator("button[aria-pressed]", { hasText: "Electronics" }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Electronics");

    await section.locator("button[aria-pressed]", { hasText: "All" }).click();
    await expect(cards).toHaveCount(DEAL_SPOTLIGHT_SLOTS.length);

    // 6. Add to cart updates cart and shows toast
    const firstAddBtn = cards.first().locator("button:has-text('Add to cart')");
    await firstAddBtn.click();
    await expect(page.locator("text=Added to cart").first()).toBeVisible();

    const cartCount = await page.evaluate(() => {
      try {
        const raw = localStorage.getItem("hm-cart");
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed?.state?.items?.length ?? 0;
      } catch {
        return 0;
      }
    });
    expect(cartCount).toBeGreaterThanOrEqual(1);

    await section.screenshot({ path: "test-results/screenshots/deals-desktop.png" });
  });

  test("Tablet (768x1024): responsive grid & no page horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/shop", { waitUntil: "networkidle" });

    const section = page.locator("#deals");
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);

    const hasOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth + 1;
    });
    expect(hasOverflow).toBe(false);

    const cards = section.locator("div.rounded-b-3xl:has(h3)");
    await expect(cards.first()).toBeVisible();
    await expect(cards).toHaveCount(DEAL_SPOTLIGHT_SLOTS.length);

    await section.screenshot({ path: "test-results/screenshots/deals-tablet.png" });
  });

  test("Mobile (390x844): stacked cards, touch-friendly CTA & no page overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shop", { waitUntil: "networkidle" });

    const section = page.locator("#deals");
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);

    const hasOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth + 1;
    });
    expect(hasOverflow).toBe(false);

    const firstCard = section.locator("div.rounded-b-3xl:has(h3)").first();
    await expect(firstCard).toBeVisible();
    const btn = firstCard.locator("button:has-text('Add to cart')");
    const btnBox = await btn.boundingBox();
    expect(btnBox).not.toBeNull();
    expect(btnBox!.height).toBeGreaterThanOrEqual(30);

    await section.screenshot({ path: "test-results/screenshots/deals-mobile.png" });
  });
});
