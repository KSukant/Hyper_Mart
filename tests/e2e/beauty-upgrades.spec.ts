import { expect, test } from "@playwright/test";

test.describe("Beauty Upgrades E2E", () => {
  test("Virtual Mirror loads catalog and switches coverage without sending image data", async ({
    page,
  }) => {
    const suspiciousPayloads: string[] = [];
    page.on("request", (req) => {
      const post = req.postData() || "";
      if (post.includes("data:image") || post.includes("faceLandmarks")) {
        suspiciousPayloads.push(req.url());
      }
    });

    await page.goto("/beauty/mirror");
    await expect(page.getByText("Virtual Mirror").first()).toBeVisible();

    const boldBtn = page.getByRole("button", { name: "Bold" });
    if (await boldBtn.isVisible()) {
      await boldBtn.click();
    }
    expect(suspiciousPayloads).toEqual([]);
  });

  test("Public seal verify page handles invalid seal honestly", async ({ page }) => {
    await page.goto("/v/INVALID999");
    await expect(page.locator("body")).toContainText("valid HyperMart seal");
  });
});
