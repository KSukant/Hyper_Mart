import { expect, test, type Page } from "@playwright/test";
import { IS_API_MODE, gotoStable, nextPhone, seedCustomerOrder, staffApi, staffPage } from "./helpers/api";
import { addProductAndFillCheckoutToPayment, loginCustomerUi, placeCheckoutExpectingOrder } from "./helpers/customer";

test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

test.describe("admin portal on the backend", () => {
  test("1. ADM-001 signs in with password + authenticator code; dashboard shows backend KPIs and updates live", async ({
    browser,
    playwright,
  }) => {
    const admin = await staffPage(browser, "admin", "ADM-001");
    const { page } = admin;
    await expect(page.getByTestId("staff-id").first()).toHaveText("ADM-001");
    await gotoStable(page, "/admin");
    const totalCard = page.getByRole("link", { name: /Total Orders/ });
    const api = await staffApi(playwright, "ADM-001", "admin");
    const kpi = await api.get("/reports/dashboard");
    await expect(totalCard).toContainText(String(kpi.totalOrders));

    // A customer order arrives: the card moves without a reload.
    await seedCustomerOrder(playwright);
    await expect(totalCard).toContainText(String(kpi.totalOrders + 1), { timeout: 20_000 });

    // The session survives a reload.
    await page.reload();
    await expect(page.getByTestId("staff-chip").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("staff-id").first()).toHaveText("ADM-001");

    // "Sign out all sessions" ends it everywhere.
    await page.getByTestId("sign-out-all").first().click();
    await expect(page).toHaveURL(/\/login\/admin/);
    await gotoStable(page, "/admin");
    await expect(page).toHaveURL(/\/login\//);
    await admin.context.close();
  });

  test("12. guard: operations and picker accounts cannot open the Admin portal", async ({ browser }) => {
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/admin");
    await expect(ops.page).not.toHaveURL(/\/admin$/);
    await expect(ops.page.getByRole("heading", { name: "Admin Business Hub" })).toHaveCount(0);
    await ops.context.close();

    const picker = await staffPage(browser, "warehouse", "WH-411");
    await picker.page.goto("/admin/users");
    await expect(picker.page).not.toHaveURL(/\/admin\/users/);
    await picker.context.close();
  });
});

/** The catalogue story: one new product, used by the next three tests (so this block runs in order). */
test.describe.serial("admin catalogue on the backend", () => {
  const suffix = String(Date.now()).slice(-6);
  const productCode = `PADM${suffix}`;
  const slug = `e2e-admin-honey-${suffix}`;
  const skuCode = `HM-${productCode}-DEF`;
  const name = `Admin Honey ${suffix}`;
  const barcode = `891${String(Number(suffix) + 100000000).slice(0, 9)}2`;

  test.setTimeout(150_000);

  const gotoPriceBox = async (page: Page) => {
    await gotoStable(page, `/admin/products/${productCode}`);
    await expect(page.getByTestId("sku-table")).toBeVisible({ timeout: 20_000 });
  };

  test("2. Admin creates a product + SKU + price; it shows on the customer site and a customer can buy it", async ({
    browser,
    page,
    request,
    playwright,
  }) => {
    const admin = await staffPage(browser, "admin", "ADM-002");
    const a = admin.page;
    await gotoStable(a, "/admin/products/new");
    await expect(a.getByTestId("catalogue-details")).toBeVisible({ timeout: 20_000 });
    await a.getByLabel("Product name").fill(name);
    await a.getByLabel("Product code").fill(productCode);
    await a.getByLabel("URL slug").fill(slug);
    await a.getByLabel("Category").selectOption({ index: 1 });
    await a.getByLabel("Unit").fill("500 g");
    await a.getByLabel("HSN code").fill("1101");
    await a.getByLabel("GST rate").fill("5");
    await a.getByLabel("Description").fill("Pure forest honey created from the Admin portal");
    await a.getByLabel("SKU code (main)").fill(skuCode);
    const row = a.getByTestId("sku-row").first();
    await row.getByLabel("Barcode").fill(barcode);
    await row.getByLabel("Price", { exact: true }).fill("249");
    await row.getByLabel("MRP").fill("299");
    await a.getByRole("button", { name: /Publish product/ }).click();
    await expect(a).toHaveURL(/\/admin\/products$/, { timeout: 20_000 });
    await expect(a.getByText(name).first()).toBeVisible();

    // Stock comes from the warehouse, not from the Admin form.
    const officer = await staffApi(playwright, "WH-441", "warehouse");
    await officer.post("/inventory/receive", {
      warehouseCode: "wh-cbe-01",
      referenceCode: `RCV-ADM-${suffix}`,
      lines: [{ skuCode, qty: 20 }],
    });

    // The customer sees it and buys it.
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await gotoStable(page, `/product/${slug}`);
    await expect(page.locator("body")).toContainText(name);
    await expect(page.locator("body")).toContainText("249");
    await addProductAndFillCheckoutToPayment(page, phone, slug);
    await page.getByText(/Cash on delivery/i).first().click();
    expect(await placeCheckoutExpectingOrder(page)).toMatch(/^HM-\d{6}-\d{4}$/);
    await admin.context.close();
  });

  test("3. a price change above the threshold with approval ON says 'approval required'; a small one applies", async ({
    browser,
    playwright,
  }) => {
    const root = await staffApi(playwright, "ADM-001", "admin");
    const set = await root.put("/admin/settings/pricingRules", {
      value: { priceApprovalEnabled: true, priceChangeApprovalThresholdPct: 30 },
      reason: "E2E: switch approval on",
    });
    expect(set.key).toBe("pricingRules");
    try {
      const admin = await staffPage(browser, "admin", "ADM-002");
      const a = admin.page;
      await gotoPriceBox(a);
      const row = a.getByTestId("sku-row").first();
      await a.getByLabel("Reason for this change").fill("E2E big price change");
      await row.getByLabel("Price", { exact: true }).fill("400");
      await row.getByLabel("MRP").fill("450");
      await a.getByRole("button", { name: /Publish product/ }).click();
      await expect(a.getByTestId("product-save-notice")).toContainText(/approval/i, { timeout: 15_000 });
      await expect(a).toHaveURL(new RegExp(`/admin/products/${productCode}`));

      // Nothing changed: the history still has one current price of 249.
      await a.reload();
      await expect(a.getByTestId("sku-table")).toBeVisible({ timeout: 20_000 });
      await a.getByTestId("sku-table").getByRole("button", { name: "View" }).first().click();
      await expect(a.getByTestId("price-history")).toContainText("₹249");
      await expect(a.getByTestId("price-history")).not.toContainText("₹400");

      // A change inside the threshold applies, and the history shows both.
      const row2 = a.getByTestId("sku-row").first();
      await a.getByLabel("Reason for this change").fill("E2E small price change");
      await row2.getByLabel("Price", { exact: true }).fill("259");
      await a.getByRole("button", { name: /Publish product/ }).click();
      await expect(a).toHaveURL(/\/admin\/products$/, { timeout: 20_000 });
      await gotoPriceBox(a);
      await a.getByTestId("sku-table").getByRole("button", { name: "View" }).first().click();
      await expect(a.getByTestId("price-history")).toContainText("₹259");
      await expect(a.getByTestId("price-history")).toContainText("₹249");
      await admin.context.close();
    } finally {
      await root.put("/admin/settings/pricingRules", {
        value: { priceApprovalEnabled: false, priceChangeApprovalThresholdPct: 30 },
        reason: "E2E: switch approval off again",
      });
    }
  });

  test("4. an offer shows the discounted price to the customer; a clashing offer names the winner", async ({
    browser,
    page,
  }) => {
    const admin = await staffPage(browser, "admin", "ADM-002");
    const a = admin.page;
    const create = async (code: string, label: string, pct: number) => {
      await gotoStable(a, "/admin/promotions");
      await a.getByRole("button", { name: /Create offer/ }).click();
      const form = a.getByTestId("offer-form");
      await expect(form).toBeVisible({ timeout: 20_000 });
      await form.getByLabel("Offer code").fill(code);
      await form.getByLabel("Offer product").selectOption({ label: name });
      await form.getByLabel("Offer label").fill(label);
      await form.getByLabel("Discount percent").fill(String(pct));
      await form.getByLabel("Offer reason").fill("E2E offer");
      await form.getByRole("button", { name: "Create offer" }).click();
    };
    await create(`OADM${suffix}A`, "E2E twenty off", 20);
    await expect(a.getByText(`E2E twenty off`).first()).toBeVisible({ timeout: 20_000 });

    await gotoStable(page, `/product/${slug}`);
    await expect(page.locator("body")).toContainText(/20%\s*off|₹207/i, { timeout: 20_000 });

    await create(`OADM${suffix}B`, "E2E ten off", 10);
    await expect(a.getByTestId("offer-conflict")).toContainText(`winner is OADM${suffix}A`, { timeout: 20_000 });
    await admin.context.close();
  });
});

test.describe("admin locations and settings on the backend", () => {
  test.setTimeout(150_000);

  test("5. pincode COD switched off in Admin: customer checkout says COD is not available there", async ({
    browser,
    page,
    request,
    playwright,
  }) => {
    const pin = "641035";
    const root = await staffApi(playwright, "ADM-001", "admin");
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    try {
      await gotoStable(a, "/admin/locations");
      await expect(a.getByTestId("pincodes")).toBeVisible({ timeout: 20_000 });
      await a.getByLabel("Reason for location change").fill("E2E: no COD in this area");
      await a.getByLabel("Search pincodes").fill(pin);
      await a.getByLabel(`COD ${pin}`).click();
      await expect(a.getByTestId("location-ok")).toBeVisible({ timeout: 15_000 });
      await expect(a.getByLabel(`COD ${pin}`)).toHaveText("Off");

      const phone = nextPhone();
      await loginCustomerUi(page, request, phone);
      await addProductAndFillCheckoutToPayment(page, phone, "minimalist-niacinamide-serum-30ml", pin);
      await expect(page.locator("body")).toContainText(/Blocked by Admin|not available/i, { timeout: 20_000 });
      await expect(page.getByRole("button", { name: /Pay ₹/ }).first()).toBeVisible();
    } finally {
      await root.post("/admin/locations/pincodes/bulk-update", {
        updates: [{ pincode: pin, codEligible: true, codBlockedReason: null }],
        reason: "E2E: restore COD",
      });
      await admin.context.close();
    }
  });

  test("6. free-delivery threshold changed in Settings: the customer's cart delivery fee changes", async ({
    browser,
    page,
    request,
    playwright,
  }) => {
    const root = await staffApi(playwright, "ADM-001", "admin");
    const before = (await root.get("/admin/settings")).settings.deliveryRules as Record<string, number>;
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    try {
      await gotoStable(a, "/admin/settings");
      const box = a.getByTestId("setting-deliveryRules");
      await expect(box).toBeVisible({ timeout: 20_000 });
      await box.getByLabel("Free delivery threshold", { exact: true }).fill("5000");
      await box.getByLabel("Reason for Delivery fees").fill("E2E: raise free-delivery threshold");
      await box.getByRole("button", { name: /Save Delivery fees/ }).click();
      await expect(a.getByTestId("setting-msg-deliveryRules")).toContainText("Saved", { timeout: 15_000 });

      // The audit log has it.
      const logs = (await root.get("/admin/audit-logs?action=settings.updated")).items as Array<{ entityCode: string; reason: string }>;
      expect(logs.some((l) => l.entityCode === "deliveryRules" && /free-delivery/.test(l.reason))).toBeTruthy();

      const phone = nextPhone();
      await loginCustomerUi(page, request, phone);
      await gotoStable(page, "/product/minimalist-niacinamide-serum-30ml");
      await addProductAndFillCheckoutToPayment(page, phone);
      await gotoStable(page, "/cart");
      // 641004 is a band-B area: with the threshold above the basket the customer now pays ₹40 delivery.
      await expect(page.locator("body")).toContainText(/Delivery\s*₹\s*40/, { timeout: 20_000 });
      await expect(page.locator("body")).not.toContainText(/Delivery\s*Free/);
    } finally {
      await root.put("/admin/settings/deliveryRules", { value: before, reason: "E2E: restore delivery rules" });
      await admin.context.close();
    }
  });
});
