import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { width: 1440, height: 900, name: "desktop" },
  { width: 768, height: 1024, name: "tablet" },
  { width: 390, height: 844, name: "mobile" },
];

const EXPECTED_PANELS = [
  { label: "Food & Groceries", href: "/category/food" },
  { label: "Fashion & Apparel", href: "/category/fashion" },
  { label: "Beauty & Personal Care", href: "/category/beauty" },
  { label: "Electronics & Appliances", href: "/category/electronics" },
];

for (const vp of VIEWPORTS) {
  test(`Shop by department section on ${vp.name} (${vp.width}x${vp.height})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto("/shop", { waitUntil: "domcontentloaded" });

    const section = page.locator("#departments");
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);

    // 1. Check section headings
    await expect(section.locator("text=FOUR DEPARTMENTS · ONE CART")).toBeVisible();
    await expect(section.locator("h2", { hasText: /Shop by/i })).toBeVisible();

    // 2. Check all 4 department artwork links are rendered and visible
    const visiblePanels = section.locator('a[aria-label^="Shop "]').filter({ visible: true });
    await expect(visiblePanels).toHaveCount(4);

    for (const dept of EXPECTED_PANELS) {
      const panel = section.locator(`a[aria-label="Shop ${dept.label}"]`).filter({ visible: true }).first();
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute("href", dept.href);

      const img = panel.locator("img");
      await expect(img).toBeVisible();
      const imgBox = await img.boundingBox();
      expect(imgBox).not.toBeNull();
      expect(imgBox!.width).toBeGreaterThanOrEqual(120);
      expect(imgBox!.height).toBeGreaterThanOrEqual(120);
    }

    // 3. Confirm repetitive delivery-blurb rows remain absent from department cards
    await expect(section.locator("text=Fresh items today or tomorrow")).toHaveCount(0);
    await expect(section.locator("text=Delivery in 2-4 days")).toHaveCount(0);
    await expect(section.locator("text=Cold-chain delivery")).toHaveCount(0);
    await expect(section.locator("text=Add items from any department")).toHaveCount(0);
    await expect(section.locator("text=Track every shipment in one order")).toHaveCount(0);

    await section.screenshot({
      path: `test-results/screenshots/department-section-${vp.name}.png`,
    });
  });
}
