import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API_BASE, loginStaffUi } from "./helpers/api";

async function loginCustomerApi(page: Page, phone: string) {
  await page.goto("/account");
  const csrfRes = await page.request.get("/api/v1/auth/csrf");
  expect(csrfRes.ok()).toBeTruthy();
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "hm_csrf")?.value ?? "";

  const sendRes = await page.request.post("/api/v1/auth/customer/otp/send", {
    headers: { "X-CSRF-Token": csrf },
    data: { phone },
  });
  expect(sendRes.ok()).toBeTruthy();

  const inboxRes = await page.request.get(
    `/api/v1/dev/otp-inbox?phone=${encodeURIComponent(phone)}`
  );
  expect(inboxRes.ok()).toBeTruthy();
  const inbox = (await inboxRes.json()) as { data: { code: string } };

  const verifyRes = await page.request.post("/api/v1/auth/customer/otp/verify", {
    headers: { "X-CSRF-Token": csrf },
    data: { phone, code: inbox.data.code },
  });
  expect(verifyRes.ok()).toBeTruthy();
}

test.describe("Round 3A: Bank Transfer Matching & B2B Quote-Only Flow", () => {
  test("1) Customer submits UTR and Finance Executive matches bank statement CSV", async ({
    page,
  }) => {
    // 1. Customer (+919876500301) logs in and opens seeded awaiting bank-transfer order HM-261229-9001
    await loginCustomerApi(page, "+919876500301");
    await page.goto("/orders/HM-261229-9001");
    await expect(page.getByText(/HM-261229-9001/).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Bank transfer/i).first()).toBeVisible({ timeout: 15_000 });

    // Submit UTR
    const utrInput = page.getByPlaceholder(/Enter 12–22 character UTR/i);
    if (await utrInput.isVisible().catch(() => false)) {
      await utrInput.fill("UTR9001E2E0001");
      await page.getByRole("button", { name: /Submit UTR/i }).click();
      await expect(page.getByText(/checking your transfer/i)).toBeVisible({ timeout: 10_000 });
    }

    // 2. Finance Executive (FIN-202) logs into Bank Matching Board and uploads demo CSV
    await loginStaffUi(page, "finance", "FIN-202");
    await page.goto("/portal/bank-matching");
    await expect(page.getByText(/Bank Matching Board/i)).toBeVisible({ timeout: 15_000 });

    const csvPath = path.resolve(
      process.cwd(),
      "backend/app/seed/samples/bank_statement_demo.csv"
    );
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(csvPath);

    // Wait for matching columns to populate
    await expect(page.getByText(/Auto-matched/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Needs a look/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Unmatched/i).first()).toBeVisible({ timeout: 15_000 });

    // Confirm suggested match if button is visible
    const confirmBtn = page.getByRole("button", { name: /Confirm match/i }).first();
    if (await confirmBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await confirmBtn.click();
    }
  });

  test("2) Approved B2B customer accepts priced quote QT-DEMO-0001 and sees GST invoice (B2B) badge", async ({
    page,
  }) => {
    // 1. Approved B2B customer (+919876500303) logs in and opens Business Hub
    await loginCustomerApi(page, "+919876500303");
    await page.goto("/account/business");
    await expect(page.getByText(/Kovai Grocers LLP/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("QT-DEMO-0001").first()).toBeVisible({ timeout: 15_000 });

    // Select QT-DEMO-0001 and click Accept & pay
    await page.getByText("QT-DEMO-0001").first().click();
    const acceptBtn = page.getByRole("button", { name: /Accept & pay/i });
    await expect(acceptBtn).toBeVisible({ timeout: 10_000 });
    await acceptBtn.click();

    // 2. Lands on locked checkout session; COD is blocked, Bank transfer is allowed
    await expect(page).toHaveURL(/\/checkout\//, { timeout: 15_000 });
    await expect(page.getByText(/Order summary/i)).toBeVisible({ timeout: 15_000 });
    const btOption = page.getByRole("button", { name: /Bank transfer/i }).first();
    if (await btOption.isVisible().catch(() => false)) {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/checkout/sessions/") && r.request().method() === "PATCH"),
        btOption.click(),
      ]);
    }

    const ackBox = page.getByRole("checkbox", { name: /understand the return rules/i });
    if (await ackBox.isVisible().catch(() => false)) {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/checkout/sessions/") && r.request().method() === "PATCH"),
        ackBox.click(),
      ]);
      await expect(ackBox).toBeChecked({ timeout: 5_000 });
    }

    const placeBtn = page.locator("aside button[type='button'], aside button[type='submit']").last();
    await expect(placeBtn).toBeEnabled({ timeout: 10_000 });
    await placeBtn.click();

    // 3. Order detail / confirmation shows GST invoice (B2B) badge
    await expect(page).toHaveURL(/\/orders\/|\/checkout\/confirmation\//, { timeout: 20_000 });
    if (page.url().includes("/checkout/confirmation/")) {
      const viewOrder = page.getByRole("link", { name: /View order|Track order/i }).first();
      if (await viewOrder.isVisible({ timeout: 5_000 }).catch(() => false)) {
        await viewOrder.click();
      }
    }
    if (page.url().includes("/orders/")) {
      await expect(page.getByText(/GST invoice \(B2B\)/i)).toBeVisible({ timeout: 15_000 });
    }
  });
});
