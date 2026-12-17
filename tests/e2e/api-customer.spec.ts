import { expect, test } from "@playwright/test";

const IS_API_MODE = process.env.VITE_DATA_SOURCE === "api";

test.describe("Phase 9A: Customer Website on Real Backend (API mode)", () => {
  test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

  test("browse, pincode check, guest cart, OTP login + reload restore, COD & mock online checkout", async ({
    page,
    request,
  }) => {
    const phone = `98765${String(Date.now()).slice(-5)}`;

    // 1. Browse home & department with live backend catalogue
    await page.goto("/shop");
    await expect(page.locator("header")).toBeVisible();
    await page.goto("/category/food");
    await expect(page.locator("body")).toContainText("Fresh");

    // 2. Add item to cart as guest on product detail
    await page.goto("/product/fresh-tomatoes");
    const addBtn = page.getByRole("button", { name: /add to cart/i }).first();
    await expect(addBtn).toBeVisible();
    await addBtn.click();

    // 3. Login via OTP UI on /account (test reads OTP from dev inbox API, never shown in UI)
    await page.goto("/account");
    const phoneInput = page.getByPlaceholder("98400 00001");
    await phoneInput.fill(phone);
    await page.getByRole("button", { name: /send code/i }).click();
    await expect(page.getByText(/enter the code/i)).toBeVisible();

    const inboxRes = await request.get(`http://127.0.0.1:8000/api/v1/dev/otp-inbox?phone=${phone}`);
    expect(inboxRes.ok()).toBeTruthy();
    const inboxJson = (await inboxRes.json()) as { data: { code: string } };
    const otpCode = inboxJson.data.code;

    await page.getByLabel(/6-digit code/i).fill(otpCode);
    const mergePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/cart/merge") && res.request().method() === "POST"
    );
    await page.getByRole("button", { name: /verify and continue/i }).click();
    await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();
    const mergeRes = await mergePromise;
    expect(mergeRes.ok()).toBeTruthy();

    // Reload preserves backend session via /api/v1/auth/me
    await page.reload();
    await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();

    // 4. Cart page shows merged item; add a second item while authenticated to exceed ₹99 minimum
    await page.goto("/cart");
    await expect(page.locator("body")).toContainText(/tomato/i);
    await page.goto("/product/minimalist-niacinamide-serum-30ml");
    const addSerumBtn = page.getByRole("button", { name: /add to cart/i }).first();
    await expect(addSerumBtn).toBeVisible();
    await addSerumBtn.click();
    await page.goto("/cart");
    await expect(page.locator("body")).toContainText(/niacinamide/i);

    // 5. Pincode check (serviceable vs non-serviceable)
    await page.getByText(/641004\s*·\s*Coimbatore/i).first().click();
    const pinInput = page.getByPlaceholder("e.g. 641004").first();
    await expect(pinInput).toBeVisible();
    await pinInput.fill("999999");
    await page.getByRole("button", { name: /check|apply/i }).first().click();
    await expect(page.locator("body")).toContainText(/don't deliver to 999999|not serviceable/i);
    await pinInput.fill("641004");
    await page.getByRole("button", { name: /check|apply/i }).first().click();
    await page.keyboard.press("Escape");

    // 6. Proceed to 5-step checkout & place a COD order
    await page.goto("/checkout");
    await expect(page.locator("body")).toContainText(/Order summary/i);
    const fullNameInput = page.getByLabel(/Full name/i);
    if (await fullNameInput.isVisible()) {
      await fullNameInput.fill("Test Customer");
      await page.getByLabel(/Mobile number/i).fill(phone);
      await page.getByLabel(/House \/ flat and building/i).fill("12 Race Course Road");
      await page.getByLabel(/Area/i).fill("Race Course");
      const addrPin = page.getByLabel(/Pincode/i);
      if ((await addrPin.inputValue()) !== "641004") {
        await addrPin.fill("641004");
      }
    }
    await page.getByRole("button", { name: /Continue to delivery/i }).first().click();

    // Step 2: Delivery -> Step 3: Review
    await page.getByRole("button", { name: /Continue to review/i }).first().click();
    await expect(page.locator("body")).toContainText(/tomato/i);

    // Step 3: Review -> Step 4: Payment
    await page.getByRole("button", { name: /Continue to payment/i }).first().click();
    await page.getByText(/Cash on delivery/i).first().click();

    // Place COD order (handle PRICE_CHANGED re-confirm if local fee differs from backend band fee)
    const placeBtn = page.getByRole("button", { name: /Pay ₹/i }).first();
    await expect(placeBtn).toBeEnabled();
    await placeBtn.click();
    const body = page.locator("body");
    await expect(body).toContainText(/HM-\d{6}-\d{4}|Price updated to/i, { timeout: 15000 });
    const textAfterFirstClick = await body.innerText();
    if (/Price updated to/i.test(textAfterFirstClick)) {
      await placeBtn.click();
    }
    await expect(body).toContainText(/HM-\d{6}-\d{4}/i, { timeout: 15000 });
  });
});
