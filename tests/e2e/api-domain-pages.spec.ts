import { expect, test } from "@playwright/test";

const IS_API_MODE = process.env.VITE_DATA_SOURCE === "api";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

async function sectionOrder(page: import("@playwright/test").Page) {
  const ids = ["overview", "aisles", "catalog", "tools"];
  const boxes = await Promise.all(
    ids.map(async (id) => {
      const loc = page.locator(`#${id}`);
      await expect(loc, `#${id} should be visible`).toBeVisible({ timeout: 20_000 });
      const box = await loc.boundingBox();
      return { id, y: box?.y ?? -1 };
    })
  );
  for (let i = 1; i < boxes.length; i += 1) {
    expect(boxes[i].y, `${boxes[i].id} should be below ${boxes[i - 1].id}`).toBeGreaterThan(
      boxes[i - 1].y
    );
  }
  return boxes.map((b) => b.id);
}

test("Fashion, Beauty, and Electronics follow Food section order with live backend data", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("status of 401")) {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    const url = res.url();
    if (url.includes("/api/v1/") && res.status() >= 400 && !url.includes("/auth/me")) {
      failedRequests.push(`${res.status()} ${url}`);
    }
  });

  await page.goto("/category/food", { waitUntil: "domcontentloaded" });
  await expect(page.locator('a[href^="/product/"]').first()).toBeVisible({ timeout: 20_000 });
  const foodOrder = await sectionOrder(page);

  for (const dept of ["fashion", "beauty", "electronics"] as const) {
    await page.goto(`/category/${dept}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator('a[href^="/product/"]').first()).toBeVisible({ timeout: 20_000 });
    const order = await sectionOrder(page);
    expect(order).toEqual(foodOrder);

    const productLinks = await page.locator('a[href^="/product/"]').count();
    expect(productLinks, `${dept} should render live products`).toBeGreaterThan(0);

    await expect(page.getByRole("button", { name: /All filters/i })).toBeVisible();
  }

  // Verify add-to-cart + product link navigation on a domain page
  await page.goto("/category/fashion", { waitUntil: "domcontentloaded" });
  const addBtn = page.getByRole("button", { name: /^Add/i }).first();
  await expect(addBtn).toBeVisible({ timeout: 20_000 });
  await addBtn.click();

  const firstProductHref = await page.locator('a[href^="/product/"]').first().getAttribute("href");
  expect(firstProductHref).toBeTruthy();
  await page.locator('a[href^="/product/"]').first().click();
  await expect(page).toHaveURL(new RegExp(firstProductHref!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  expect(consoleErrors, `console errors: ${consoleErrors.join("; ")}`).toEqual([]);
  expect(pageErrors, `page errors: ${pageErrors.join("; ")}`).toEqual([]);
  expect(failedRequests, `failed API requests: ${failedRequests.join("; ")}`).toEqual([]);
});
