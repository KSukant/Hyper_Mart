import { expect, test } from "@playwright/test";
import { seedCustomerOrder } from "./helpers/api";

test.describe("Order Confirmed 5 Action Buttons (API mode)", () => {
  test("1. Confirmed page -> change slot -> new slot shown", async ({ page, playwright }) => {
    const seeded = await seedCustomerOrder(playwright, {
      slug: "minimalist-niacinamide-serum-30ml",
      payment: "cod",
    });
    const cookies = await seeded.customer.storageState();
    await page.context().addCookies(cookies.cookies);

    await page.goto(`/orders/${seeded.orderCode}/confirmed`, { waitUntil: "domcontentloaded" });
    const bar = page.getByTestId("order-actions-bar");
    await expect(bar).toBeVisible({ timeout: 15_000 });

    const changeBtn = bar.getByRole("button", { name: /Change slot, address, or cancel order/i });
    await expect(changeBtn).toBeEnabled({ timeout: 15_000 });
    await changeBtn.click();

    await expect(page.getByRole("dialog", { name: /Change or cancel order/i })).toBeVisible();
    await page.getByRole("button", { name: "Tomorrow" }).click();
    await page.getByRole("button", { name: "Confirm new slot" }).click();
    await expect(page.getByText(/Slot updated/i)).toBeVisible({ timeout: 15_000 });
  });

  test("2. Confirmed page -> share tracking -> open /track/{token} in new context (no login)", async ({
    page,
    playwright,
    browser,
  }) => {
    const seeded = await seedCustomerOrder(playwright, {
      slug: "minimalist-niacinamide-serum-30ml",
      payment: "cod",
    });
    const cookies = await seeded.customer.storageState();
    await page.context().addCookies(cookies.cookies);

    await page.goto(`/orders/${seeded.orderCode}/confirmed`, { waitUntil: "domcontentloaded" });
    const bar = page.getByTestId("order-actions-bar");
    await expect(bar).toBeVisible({ timeout: 15_000 });

    const shareBtn = bar.getByRole("button", { name: /Share live tracking link/i });
    await expect(shareBtn).toBeEnabled({ timeout: 15_000 });
    await shareBtn.click();

    const urlInput = page.getByLabel("Tracking URL");
    await expect(urlInput).toBeVisible({ timeout: 15_000 });
    const trackUrl = await urlInput.inputValue();
    expect(trackUrl).toContain("/track/");

    const anonCtx = await browser.newContext();
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(trackUrl, { waitUntil: "domcontentloaded" });
    await expect(anonPage.getByText(seeded.orderCode)).toBeVisible({ timeout: 15_000 });
    await expect(anonPage.getByText(/Timeline/i)).toBeVisible();
    await expect(anonPage.locator("body")).not.toContainText("9876");
    await anonCtx.close();
  });
});
