import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { width: 360, height: 800, name: "360x800 (Compact Phone)" },
  { width: 390, height: 844, name: "390x844 (Standard Phone / iPhone)" },
  { width: 412, height: 915, name: "412x915 (Android / Pixel)" },
  { width: 768, height: 1024, name: "768x1024 (Tablet / iPad)" },
];

const ROUTES = [
  { name: "Homepage", path: "/shop" },
  { name: "Category_Food", path: "/category/food" },
  { name: "Product_FreshTomatoes", path: "/product/fresh-tomatoes" },
  { name: "Cart", path: "/cart" },
  { name: "Checkout", path: "/checkout" },
];

for (const vp of VIEWPORTS) {
  test.describe(`Mobile & Tablet Responsiveness - ${vp.name}`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
    });

    for (const route of ROUTES) {
      test(`${route.name} (${route.path}) satisfies all mobile requirements`, async ({
        page,
      }) => {
        const consoleErrors: string[] = [];
        page.on("console", (msg) => {
          if (msg.type() === "error" && !msg.text().includes("401 (Unauthorized)")) {
            consoleErrors.push(msg.text());
          }
        });
        page.on("pageerror", (err) => {
          consoleErrors.push(err.message);
        });

        await page.goto(route.path, { waitUntil: "networkidle" });

        // 1. Assert: No horizontal overflow (document.scrollWidth <= window.innerWidth)
        const overflow = await page.evaluate(() => {
          const scrollWidth = document.documentElement.scrollWidth;
          const clientWidth = document.documentElement.clientWidth;
          const innerWidth = window.innerWidth;
          return {
            scrollWidth,
            clientWidth,
            innerWidth,
            hasOverflow: scrollWidth > innerWidth + 1,
          };
        });
        expect(
          overflow.hasOverflow,
          `Page ${route.path} has horizontal overflow: scrollWidth=${overflow.scrollWidth}, innerWidth=${overflow.innerWidth}`
        ).toBe(false);

        // 2. Assert: 2-tier mobile sticky header + 40px delivery location bar
        if (vp.width < 1024) {
          const header = page.locator("header.sticky");
          await expect(header).toBeVisible();
          const headerBox = await header.boundingBox();
          expect(headerBox).not.toBeNull();
          expect(headerBox!.y).toBeLessThanOrEqual(1);
          // Tier 1 (56px) + Tier 2 mobile domain switcher (~39.5px) = ~95.5px
          expect(headerBox!.height).toBeGreaterThanOrEqual(80);
          expect(headerBox!.height).toBeLessThanOrEqual(112);

          // Primary top bar height should be 56px (h-14)
          const topBar = header.locator("div.h-14").first();
          await expect(topBar).toBeVisible();
          const topBarBox = await topBar.boundingBox();
          expect(topBarBox).not.toBeNull();
          expect(Math.abs(topBarBox!.height - 56)).toBeLessThanOrEqual(1);

          // Mobile domain switcher strip inside header is visible
          await expect(header.locator('nav[aria-label="Mobile Domain Switcher"]')).toBeVisible();

          // Location button (40px row) exists under header on mobile
          const locationBtn = page.locator("button", { hasText: "Deliver to" }).first();
          if (await locationBtn.isVisible()) {
            const locBox = await locationBtn.boundingBox();
            expect(locBox).not.toBeNull();
            expect(Math.round(locBox!.height)).toBeGreaterThanOrEqual(38);
          }
        }

        // 3. Assert: Core mobile header action buttons have >= 40px touch targets
        if (vp.width < 1024) {
          for (const label of ["Open navigation menu", "Search HyperMart"]) {
            const actionBtn = page.locator(`header.sticky button[aria-label="${label}"]`);
            await expect(actionBtn).toBeVisible();
            const box = await actionBtn.boundingBox();
            expect(box).not.toBeNull();
            expect(box!.width).toBeGreaterThanOrEqual(40);
            expect(box!.height).toBeGreaterThanOrEqual(40);
          }
          const wishLink = page.locator('header.sticky div.h-14 a[href="/account/wishlist"]').first();
          await expect(wishLink).toBeVisible();
          const wishBox = await wishLink.boundingBox();
          expect(wishBox).not.toBeNull();
          expect(wishBox!.width).toBeGreaterThanOrEqual(40);
          expect(wishBox!.height).toBeGreaterThanOrEqual(40);
        }

        // 4. Assert: Sticky bars never cover content
        const bottomPadding = await page.evaluate(() => {
          const main = document.querySelector("main");
          if (!main) return 0;
          const style = window.getComputedStyle(main);
          return parseFloat(style.paddingBottom) || 0;
        });
        if (vp.width < 1024) {
          expect(bottomPadding).toBeGreaterThanOrEqual(56);
        }

        // 5. Assert: No console errors during page render
        expect(consoleErrors).toEqual([]);

        // 6. Save screenshot for review
        await page.screenshot({
          path: `test-results/screenshots/${vp.width}x${vp.height}-${route.name}.png`,
          fullPage: false,
        });
      });
    }
  });
}
