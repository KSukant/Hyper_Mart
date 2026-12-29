import { expect, test, type Page } from "@playwright/test";
import { loginStaffUi, nextPhone, staffApi } from "./helpers/api";

function makeValidGstin(panFive: string, digitsFour: string): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const prefix = `33${panFive}${digitsFour}C1Z`;
  let total = 0;
  for (let i = 0; i < 14; i += 1) {
    const v = chars.indexOf(prefix[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    total += Math.floor(p / 36) + (p % 36);
  }
  return prefix + chars[(36 - (total % 36)) % 36];
}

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

  const nextCookies = await page.context().cookies();
  const nextCsrf = nextCookies.find((c) => c.name === "hm_csrf")?.value ?? csrf;

  await page.request.patch("/api/v1/customer/profile", {
    headers: { "X-CSRF-Token": nextCsrf },
    data: {
      fullName: "E2E Round3A Buyer",
      email: `${phone.replace("+", "")}@example.test`,
      acceptTerms: true,
    },
  });

  const addrRes = await page.request.post("/api/v1/customer/addresses", {
    headers: { "X-CSRF-Token": nextCsrf },
    data: {
      label: "Home",
      recipientName: "E2E Round3A Buyer",
      phone,
      line1: "42 Avinashi Road",
      area: "Peelamedu",
      city: "Coimbatore",
      state: "Tamil Nadu",
      pincode: "641004",
      isDefault: true,
    },
  });
  expect(addrRes.ok()).toBeTruthy();
  const addr = (await addrRes.json()) as { data: { id: string } };
  return { csrf: nextCsrf, addressId: addr.data.id };
}

test.describe("Round 3A: Bank Transfer Matching & B2B Quote-Only Flow", () => {
  test("1) Customer submits UTR and Finance Executive matches bank statement CSV", async ({
    page,
  }) => {
    const phone = `+91${nextPhone()}`;
    const { csrf, addressId } = await loginCustomerApi(page, phone);

    // Pick a product and create a >= ₹10,000 bank-transfer order via checkout v2 API
    const prodRes = await page.request.get("/api/v1/catalogue/products?department=electronics&limit=5");
    expect(prodRes.ok()).toBeTruthy();
    const prods = (await prodRes.json()) as {
      data: { items: Array<{ defaultSkuCode: string; priceInfo: { finalPricePaise: number } }> };
    };
    const item = prods.data.items[0];
    const qty = Math.max(1, Math.ceil(1_100_000 / Math.max(1, item.priceInfo.finalPricePaise)));

    const sessRes = await page.request.post("/api/v1/checkout/sessions", {
      headers: { "X-CSRF-Token": csrf, "Idempotency-Key": `e2e-bt-${Date.now()}` },
      data: {
        items: [{ skuCode: item.defaultSkuCode, qty }],
        addressId,
        paymentMethod: "bank_transfer",
      },
    });
    expect(sessRes.ok()).toBeTruthy();
    const sess = (await sessRes.json()) as {
      data: {
        sessionCode: string;
        quoteVersion: number;
        serviceability?: { slotsByDay?: Array<{ date: string; slots: Array<{ slotCode: string; available?: boolean; eligible?: boolean }> }> };
      };
    };
    const firstDay = sess.data.serviceability?.slotsByDay?.[0];
    const firstSlot = firstDay?.slots?.find((s) => s.available !== false && s.eligible !== false) ?? firstDay?.slots?.[0];

    const patchRes = await page.request.patch(`/api/v1/checkout/sessions/${sess.data.sessionCode}`, {
      headers: { "X-CSRF-Token": csrf },
      data: {
        paymentMethod: "bank_transfer",
        slotDate: firstDay?.date,
        slotCode: firstSlot?.slotCode,
        returnRulesAck: true,
      },
    });
    expect(patchRes.ok()).toBeTruthy();
    const patched = (await patchRes.json()) as {
      data: { quoteVersion: number; quote: { summary: { totalPaise: number } } };
    };

    const payRes = await page.request.post(`/api/v1/checkout/sessions/${sess.data.sessionCode}/pay`, {
      headers: { "X-CSRF-Token": csrf, "Idempotency-Key": `e2e-bt-pay-${Date.now()}` },
      data: { expectedQuoteVersion: patched.data.quoteVersion, paymentMethod: "bank_transfer" },
    });
    expect(payRes.ok()).toBeTruthy();
    const paid = (await payRes.json()) as { data: { orderCode: string } };
    const orderCode = paid.data.orderCode;
    const totalPaise = patched.data.quote.summary.totalPaise;

    // 1. Customer opens order page & submits UTR
    await page.goto(`/orders/${orderCode}`);
    await expect(page.getByText(new RegExp(orderCode)).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Bank transfer/i).first()).toBeVisible({ timeout: 15_000 });

    const utrInput = page.getByPlaceholder(/enter 12-22 char UTR/i);
    await expect(utrInput).toBeVisible({ timeout: 10_000 });
    await utrInput.fill(`UTRE2E${Date.now()}`.slice(0, 16));
    await page.getByRole("button", { name: /Submit UTR/i }).click();
    await expect(page.getByText(/checking your transfer/i)).toBeVisible({ timeout: 10_000 });

    // 2. Finance Executive (FIN-202) logs into Bank Matching Board and uploads matching CSV
    await loginStaffUi(page, "finance", "FIN-202");
    await page.goto("/portal/bank-matching");
    await expect(page.getByText(/Bank Matching Board/i)).toBeVisible({ timeout: 15_000 });

    const todayStr = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
    const csv = [
      "Txn Date,Value Date,Narration,Debit,Credit,UTR,Balance",
      `${todayStr},${todayStr},NEFT/${orderCode}/E2E,,${(totalPaise / 100).toFixed(2)},UTR${Date.now()}A,150000.00`,
      `${todayStr},${todayStr},RTGS/UNIDENTIFIED,,9450.00,UTR${Date.now()}B,159450.00`,
    ].join("\n");

    await page.locator('input[type="file"]').setInputFiles({
      name: `stmt-${Date.now()}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csv, "utf-8"),
    });

    await expect(page.getByText(/Auto-matched/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Unmatched/i).first()).toBeVisible({ timeout: 15_000 });
  });

  test("2) Approved B2B customer accepts priced quote and sees GST invoice (B2B) badge", async ({
    page,
    playwright,
  }) => {
    const phone = `+91${nextPhone()}`;
    const { csrf } = await loginCustomerApi(page, phone);
    const digits4 = String(Math.floor(1000 + Math.random() * 8999));
    const gstin = makeValidGstin("AABCE", digits4);

    // Apply for B2B account
    const applyRes = await page.request.post("/api/v1/me/business-account", {
      headers: { "X-CSRF-Token": csrf },
      data: {
        gstin,
        legalName: "Kovai E2E Enterprises",
        billingAddress: { line1: "105 Avinashi Rd", city: "Coimbatore", pincode: "641004", state: "Tamil Nadu" },
        contactName: "E2E Buyer",
        contactPhone: phone,
      },
    });
    expect(applyRes.ok()).toBeTruthy();
    const ba = (await applyRes.json()) as { data: { id: string } };

    // Finance Manager approves
    const finMgr = await staffApi(playwright, "FIN-201", "finance");
    await finMgr.post(`/b2b/applications/${ba.data.id}/approve`);
    await finMgr.ctx.dispose();

    // Customer requests quote
    const prodRes = await page.request.get("/api/v1/catalogue/products?department=food&limit=3");
    expect(prodRes.ok()).toBeTruthy();
    const prods = (await prodRes.json()) as {
      data: { items: Array<{ defaultSkuCode: string; priceInfo: { finalPricePaise: number } }> };
    };
    const item = prods.data.items[0];
    const qRes = await page.request.post("/api/v1/me/quotes", {
      headers: { "X-CSRF-Token": csrf },
      data: { lines: [{ skuCode: item.defaultSkuCode, qty: 10 }] },
    });
    expect(qRes.ok()).toBeTruthy();
    const qData = (await qRes.json()) as {
      data: { quoteCode: string; requestedLines: Array<{ skuId: string; normalUnitPricePaise: number }> };
    };
    const quoteCode = qData.data.quoteCode;
    const skuId = qData.data.requestedLines[0].skuId;
    const unitPrice = Math.max(100, Math.round(qData.data.requestedLines[0].normalUnitPricePaise * 0.85));

    // Ops Manager prices & sends quote
    const ops = await staffApi(playwright, "OPS-301", "operations");
    await ops.put(`/b2b/quotes/${quoteCode}/price`, {
      pricedLines: [{ skuId, qty: 10, unitPricePaise: unitPrice }],
      deliveryFeePaise: 0,
    });
    await ops.post(`/b2b/quotes/${quoteCode}/send`);
    await ops.ctx.dispose();

    // Customer opens Business Hub, accepts quote, checks out with Bank transfer, sees GST invoice (B2B)
    await page.goto("/account/business");
    await expect(page.getByText(/Kovai E2E Enterprises/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(quoteCode).first()).toBeVisible({ timeout: 15_000 });

    await page.getByText(quoteCode).first().click();
    const acceptBtn = page.getByRole("button", { name: /Accept & pay/i });
    await expect(acceptBtn).toBeVisible({ timeout: 10_000 });
    await acceptBtn.click();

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
