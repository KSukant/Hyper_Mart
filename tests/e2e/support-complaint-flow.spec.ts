import { expect, test } from "@playwright/test";
import { seedCustomerOrder, staffPage } from "./helpers/api";

test("Customer raises complaint -> Support agent replies in UI -> customer sees reply", async ({
  browser,
  page,
  playwright,
}) => {
  test.setTimeout(90_000);
  const { orderCode, customer } = await seedCustomerOrder(playwright, { payment: "cod" });
  const storage = await customer.storageState();
  await page.context().addCookies(storage.cookies);
  await customer.dispose();

  // 1. Customer raises a complaint on /help/complaint
  await page.goto("/help/complaint", { waitUntil: "domcontentloaded" });
  await page.getByLabel(/Choose order/i).selectOption(orderCode);
  await page.locator('input[name="issueCategory"][value="payment_issue"]').check();
  await page
    .getByLabel(/Describe the problem/i)
    .fill("Payment confirmation question on my order.");
  await page.getByRole("button", { name: /Submit complaint/i }).click();

  const codeEl = page.getByTestId("complaint-case-code");
  await expect(codeEl).toBeVisible({ timeout: 15_000 });
  const caseCode = (await codeEl.innerText()).trim();
  expect(caseCode).toMatch(/^CASE-/);

  // 2. Support agent (SUP-102) opens /portal/support UI, selects case, and replies
  const sup = await staffPage(browser, "support", "SUP-102");
  await sup.page.goto("/portal/support", { waitUntil: "domcontentloaded" });
  const queue = sup.page.getByTestId("support-cases");
  await expect(queue).toBeVisible({ timeout: 20_000 });
  const caseBtn = queue.locator("button").filter({ hasText: caseCode }).first();
  await expect(caseBtn).toBeVisible({ timeout: 15_000 });
  await caseBtn.click();

  const replyMsg = "We have verified your missing item and initiated a resolution.";
  await queue.getByPlaceholder(/Write reply to customer/i).fill(replyMsg);
  await queue.getByRole("button", { name: /^Send$/i }).click();
  await expect(queue.getByText(replyMsg)).toBeVisible({ timeout: 15_000 });
  await sup.context.close();

  // 3. Customer opens My Complaints and sees the Support reply
  await page.getByRole("link", { name: /View in My Complaints/i }).click();
  await expect(page).toHaveURL(new RegExp(`/help/complaints\\?case=${caseCode}`), {
    timeout: 15_000,
  });
  await expect(page.getByTestId("complaint-thread")).toContainText(replyMsg, {
    timeout: 15_000,
  });
});
