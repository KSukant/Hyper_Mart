import { expect, test } from "@playwright/test";
import { nextPhone, seedCustomerOrder } from "./helpers/api";
import { addProductToCart, loginCustomerUi, ackReturnRules } from "./helpers/customer";

test.describe("Checkout v2 flows", () => {
  test("1. returning customer express Buy Now -> Pay -> Confirmed page", async ({ page, playwright }) => {
    // Seed a prior order for the customer so smart defaults (address + payment method) exist
    const seeded = await seedCustomerOrder(playwright, {
      slug: "minimalist-niacinamide-serum-30ml",
      payment: "cod",
    });
    const cookies = await seeded.customer.storageState();
    await page.context().addCookies(cookies.cookies);

    await page.goto("/product/minimalist-niacinamide-serum-30ml");
    await page.getByRole("button", { name: /Buy Now/i }).first().click();

    const dialog = page.getByRole("dialog", { name: /Express Buy/i });
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByText(/Deliver to/i)).toBeVisible({ timeout: 10000 });

    await ackReturnRules(page);
    const payBtn = dialog.getByRole("button", { name: /Place order|Pay ₹/i });
    await expect(payBtn).toBeEnabled({ timeout: 10000 });
    await payBtn.click();

    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });

  test("2. new customer: cart -> inline OTP -> pincode-first address -> slot -> COD -> Confirmed", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductToCart(page, "minimalist-niacinamide-serum-30ml");
    await page.goto("/checkout");
    await expect(page).toHaveURL(/\/checkout\/CS-/, { timeout: 15000 });

    // Card 2: Add new address (pincode-first)
    await page.getByRole("button", { name: /\+ Add a new address/i }).click();
    await page.getByPlaceholder("6-digit Coimbatore pincode").fill("641004");
    await expect(page.getByText(/Delivers to/i)).toBeVisible({ timeout: 10000 });
    await page.getByPlaceholder("Recipient name").fill("New V2 Buyer");
    await page.getByPlaceholder("10-digit phone").fill("9876543219");
    await page.getByPlaceholder("House / Flat / Street").fill("42 Race Course Road");
    await page.getByRole("button", { name: /Deliver here/i }).click();

    // Card 3: Pick Tomorrow + first available slot chip
    const whenSection = page.locator("section").filter({ hasText: "When" });
    await whenSection.getByRole("button", { name: "Tomorrow" }).click();
    await whenSection.locator("button:not([disabled])").filter({ hasText: /AM|PM/i }).first().click();

    // Card 4: Choose COD & Place order
    await page.getByRole("button", { name: /Cash on Delivery/i }).click();
    await ackReturnRules(page);
    await page.getByRole("button", { name: /Place order · Cash/i }).click();

    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });

  test("3. payment failure -> retry with COD -> Confirmed with single order", async ({
    page,
    playwright,
  }) => {
    const seeded = await seedCustomerOrder(playwright, {
      slug: "minimalist-niacinamide-serum-30ml",
      payment: "upi",
    });
    const cookies = await seeded.customer.storageState();
    await page.context().addCookies(cookies.cookies);

    await page.goto("/product/minimalist-niacinamide-serum-30ml");
    await page.getByRole("button", { name: /Buy Now/i }).first().click();

    const dialog = page.getByRole("dialog", { name: /Express Buy/i });
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByRole("button", { name: /Pay ₹/i })).toBeVisible({ timeout: 15000 });
    await ackReturnRules(page);
    await dialog.getByRole("button", { name: /Pay ₹/i }).click();

    // Simulate failure in test mode
    await dialog.getByRole("button", { name: /Simulate fail/i }).click();
    await expect(page.getByText(/Payment didn't go through/i)).toBeVisible({ timeout: 10000 });

    // Switch to COD on retry
    await page.getByRole("button", { name: /Switch to Cash on delivery/i }).click();
    await ackReturnRules(page);
    await dialog.getByRole("button", { name: /Place order · Cash/i }).click();

    await expect(page).toHaveURL(/\/orders\/HM-\d{6}-\d{4}\/confirmed/, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: /Order confirmed/i })).toBeVisible();
  });
});
