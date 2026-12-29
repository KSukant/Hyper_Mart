import { expect, test } from "@playwright/test";
import { API_BASE, loginStaffUi } from "./helpers/api";

test.describe("Phone orders (Order Assistant)", () => {
  test("OA-601 places a COD phone order with customer OTP confirmation", async ({
    page,
    request,
  }) => {
    const demoPhone = "+919876500101";

    // 1. Order assistant logs in
    await loginStaffUi(page, "operations", "OA-601");
    await expect(page).toHaveURL(/\/portal\/phone-orders\/new/);

    // 2. Find demo customer by phone
    await page.getByLabel("Customer phone number").fill(demoPhone);
    await page.getByRole("button", { name: /^Look up$/i }).click();
    await expect(page.getByText(/Ramesh/i).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: /Start phone order/i }).click();

    // 3. Add 2 items
    const searchBox = page.getByLabel("Search products");
    await expect(searchBox).toBeVisible({ timeout: 15_000 });
    await searchBox.fill("a");

    const addButtons = page.getByRole("button", { name: "+ Add" });
    await expect(addButtons.first()).toBeVisible({ timeout: 15_000 });
    await addButtons.nth(0).click();
    await expect(page.getByText("Order items (1)")).toBeVisible({ timeout: 10_000 });
    await addButtons.nth(1).click();
    await expect(page.getByText("Order items (2)")).toBeVisible({ timeout: 10_000 });

    const returnAckBoxes = page.getByLabel(/Customer informed/i);
    const ackCount = await returnAckBoxes.count();
    for (let i = 0; i < ackCount; i += 1) {
      await returnAckBoxes.nth(i).check();
    }

    await page.getByRole("button", { name: /Continue to Address & slot/i }).click();

    // 4. Pick address and delivery slot
    await page.getByText(/641004/).first().click();
    const slotBtn = page.getByRole("button", { name: /\d+\s*(AM|PM)/ }).first();
    await slotBtn.click();
    await page.getByRole("button", { name: /Continue to Review & confirm/i }).click();

    // 5. Select COD + handle duplicate confirmation if shown + Send confirmation code
    await page.getByRole("button", { name: /Cash on Delivery/i }).click();
    const dupCheck = page.getByLabel(/Customer confirms this is a new order/i);
    if (await dupCheck.isVisible().catch(() => false)) {
      await dupCheck.check();
    }

    await page.getByRole("button", { name: /Send confirmation code/i }).click();
    await expect(page.getByLabel("OTP digit 1")).toBeVisible({ timeout: 15_000 });

    // 6. Read OTP from dev SMS inbox and enter it
    const inboxRes = await request.get(`${API_BASE}/dev/sms-inbox?limit=10`);
    expect(inboxRes.ok()).toBeTruthy();
    const inboxBody = (await inboxRes.json()) as {
      data: { items: { message: string; to?: string }[] };
    };
    const smsMsg = inboxBody.data.items.find((m) => /Code \d{6}\b/.test(m.message));
    expect(smsMsg).toBeTruthy();
    const otpCode = smsMsg!.message.match(/Code (\d{6})\b/)?.[1] ?? "";
    expect(otpCode).toMatch(/^\d{6}$/);

    for (let i = 0; i < 6; i += 1) {
      await page.getByLabel(`OTP digit ${i + 1}`).fill(otpCode[i]);
    }

    await page.getByRole("button", { name: /Confirm & place order/i }).click();
    const heading = page.getByRole("heading", { name: /Order HM-.*placed/i });
    await expect(heading).toBeVisible({ timeout: 15_000 });
    const headingText = await heading.textContent();
    const orderCode = headingText?.match(/HM-[A-Z0-9-]+/)?.[0] ?? "";
    expect(orderCode).toBeTruthy();

    // 7. Verify it appears in "My phone orders" with status confirmed
    await page.getByRole("link", { name: /View in My phone orders/i }).click();
    await expect(page).toHaveURL(/\/portal\/phone-orders$/);
    const row = page.locator("tr", { hasText: orderCode });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText(/confirmed/i)).toBeVisible();
  });
});
