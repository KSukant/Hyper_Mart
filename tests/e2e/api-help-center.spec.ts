import { expect, test } from "@playwright/test";
import { IS_API_MODE, seedCustomerOrder, staffApi } from "./helpers/api";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

test("Help Center -> raise complaint on order -> support agent replies -> visible in My complaints", async ({
  page,
  playwright,
}) => {
  test.setTimeout(90_000);
  const { orderCode, customer } = await seedCustomerOrder(playwright, { payment: "cod" });
  const storage = await customer.storageState();
  await page.context().addCookies(storage.cookies);
  await customer.dispose();

  // 1. Open Help Center from "Need help?"
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: /Need help\?/i }).first().click();
  await expect(page).toHaveURL(/\/help$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /How can we help\?/i })).toBeVisible();
  await expect(page.getByText(/Live HyperMart Rules/i)).toBeVisible();

  // 2. Search works
  await page.getByRole("searchbox", { name: /Search help articles/i }).fill("delivery");
  await expect(page.getByText(/Search results/i)).toBeVisible();

  // 3. Raise a complaint on the seeded order
  await page.getByRole("link", { name: /Raise a complaint/i }).first().click();
  await expect(page).toHaveURL(/\/help\/complaint/, { timeout: 15_000 });

  await page.getByLabel(/Choose order/i).selectOption(orderCode);
  await page.locator('input[name="issueCategory"][value="payment_issue"]').check();
  await page
    .getByLabel(/Describe the problem/i)
    .fill("Testing complaint flow from Help Center to Support queue.");
  await page.getByRole("button", { name: /Submit complaint/i }).click();

  const codeEl = page.getByTestId("complaint-case-code");
  await expect(codeEl).toBeVisible({ timeout: 15_000 });
  const caseCode = (await codeEl.innerText()).trim();
  expect(caseCode).toMatch(/^CASE-/);

  // 4. Support agent logs in via API and replies to the case
  const sup = await staffApi(playwright, "SUP-102", "support");
  await sup.post(`/support/cases/${caseCode}/reply`, {
    body: "Support agent checked your order and will assist shortly.",
    internal: false,
  });
  await sup.ctx.dispose();

  // 5. Customer opens My complaints and sees Support reply
  await page.getByRole("link", { name: /View in My Complaints/i }).click();
  await expect(page).toHaveURL(new RegExp(`/help/complaints\\?case=${caseCode}`), {
    timeout: 15_000,
  });
  await expect(page.getByTestId("complaint-thread")).toContainText(
    "Support agent checked your order and will assist shortly.",
    { timeout: 15_000 }
  );
});
