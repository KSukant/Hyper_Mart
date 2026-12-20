import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { width: 1920, height: 1080, name: "1920x1080" },
  { width: 1440, height: 900, name: "1440x900" },
  { width: 1366, height: 768, name: "1366x768" },
  { width: 1280, height: 720, name: "1280x720" },
];

const SECTIONS = [
  { id: "home", label: "Home" },
  { id: "departments", label: "Departments" },
  { id: "deals", label: "Deals" },
  { id: "rewards", label: "Member Benefits" },
  { id: "footer", label: "Footer" },
] as const;

for (const vp of VIEWPORTS) {
  test.describe(`Viewport ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test(`Homepage sections navigate cleanly without header overlap or console errors at ${vp.name}`, async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" && !msg.text().includes("401 (Unauthorized)")) consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => consoleErrors.push(err.message));

      await page.goto("/shop", { waitUntil: "domcontentloaded" });
      await page.locator("#home").waitFor({ state: "visible", timeout: 15000 });

      // 1. Sticky header stays pinned at top
      const header = page.locator("header.sticky");
      await expect(header).toBeVisible();
      const initialHeaderBox = await header.boundingBox();
      expect(initialHeaderBox).not.toBeNull();
      expect(initialHeaderBox!.y).toBeLessThanOrEqual(1);

      // 2. No horizontal overflow on desktop
      const hasOverflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth + 1;
      });
      expect(hasOverflow).toBe(false);

      // 3. Sections stack cleanly without overlapping each other in document flow
      const sectionRects = await page.evaluate((ids) => {
        return ids.map((id) => {
          const el = document.getElementById(id);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { id, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
        });
      }, SECTIONS.map((s) => s.id));

      for (let i = 0; i < sectionRects.length - 1; i++) {
        const curr = sectionRects[i];
        const next = sectionRects[i + 1];
        expect(curr, `Missing section #${SECTIONS[i].id}`).not.toBeNull();
        expect(next, `Missing section #${SECTIONS[i + 1].id}`).not.toBeNull();
        expect(curr!.bottom).toBeLessThanOrEqual(next!.top + 2);
      }

      // 4. Section dots scroll cleanly so each section's heading clears the sticky header
      for (const s of SECTIONS) {
        const dot = page.locator(`button[aria-label="Go to ${s.label} section"]`);
        await expect(dot).toBeVisible();
        await dot.click();
        await page.waitForTimeout(650);

        const headerBox = await header.boundingBox();
        const headerBottom = (headerBox?.y ?? 0) + (headerBox?.height ?? 0);

        const currentSection = page.locator(`#${s.id}`);
        await expect(currentSection).toBeVisible();

        if (s.id !== "footer") {
          const heading = currentSection.locator("h1, h2, h3").first();
          await expect(heading).toBeVisible();
          const headingBox = await heading.boundingBox();
          expect(headingBox).not.toBeNull();
          expect(headingBox!.y).toBeGreaterThanOrEqual(headerBottom - 8);
          expect(headingBox!.y).toBeLessThan(vp.height);
        } else {
          const footerBox = await currentSection.boundingBox();
          expect(footerBox).not.toBeNull();
          expect(Math.abs(footerBox!.y + footerBox!.height - vp.height)).toBeLessThanOrEqual(6);
        }
      }

      expect(consoleErrors).toEqual([]);
    });
  });
}
