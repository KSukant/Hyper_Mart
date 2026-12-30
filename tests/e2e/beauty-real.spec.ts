import { expect, test } from "@playwright/test";

test.describe("Beauty Real E2E Flow", () => {
  test("Beauty department -> PDP modals show real/honest data without hardcoded fakes", async ({
    page,
  }) => {
    await page.goto("/category/beauty");
    await expect(page.locator("body")).not.toContainText("/account/beauty-routine");

    const firstCard = page.locator('a[href^="/product/"]').first();
    await expect(firstCard).toBeVisible();
    await firstCard.click();

    await expect(page).toHaveURL(/\/product\//);
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toContain("RB04A7K");
    expect(bodyText).not.toContain("HM-B2409");
    expect(bodyText).not.toContain("Tue Apr 29");
    expect(bodyText).not.toContain("manufacturer-example.com");
  });
});
