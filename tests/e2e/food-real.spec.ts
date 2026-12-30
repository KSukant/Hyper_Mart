import { expect, test } from "@playwright/test";
import { API_BASE } from "./helpers/api";

test.describe("Food Real", () => {
  test("FR-101 food policy, shelf-life modal, and free-delivery threshold", async ({
    page,
    request,
  }) => {
    const pol = await request.get(`${API_BASE}/policies/food`);
    expect(pol.status()).toBe(200);
    const polJson = await pol.json();
    expect(polJson.data.freeDeliveryThresholdPaise).toBe(30000);
    expect(polJson.data.coldChainFeePaise).toBe(0);

    await page.goto("/category/food");
    await expect(page.getByText(/Fresh/i).first()).toBeVisible({ timeout: 15_000 });

    const firstCard = page.locator("a[href^='/product/']").first();
    await expect(firstCard).toBeVisible({ timeout: 15_000 });
    await firstCard.click();

    await expect(page).toHaveURL(/\/product\//);
    await expect(page.getByText("TM250412A")).toHaveCount(0);
    await expect(page.getByText("Class-III")).toHaveCount(0);
  });
});
