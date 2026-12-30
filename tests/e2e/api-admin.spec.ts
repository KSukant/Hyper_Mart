import { expect, test, type Page } from "@playwright/test";
import { IS_API_MODE, gotoStable, nextPhone, seedCustomerOrder, staffApi, staffPage } from "./helpers/api";
import { addProductAndFillCheckoutToPayment, loginCustomerUi, placeCheckoutExpectingOrder } from "./helpers/customer";

test.skip(!IS_API_MODE, "Runs against the hypermart_e2e database");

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
    const expiryDate = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
    await officer.post("/inventory/receive", {
      warehouseCode: "wh-cbe-01",
      referenceCode: `RCV-ADM-${suffix}`,
      lines: [{ skuCode, qty: 20, batchNo: `BATCH-ADM-${suffix}`, expiryDate }],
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

test.describe.serial("admin staff, governance and sample tools on the backend", () => {
  test.setTimeout(150_000);
  const NEW_ID = "WH-991";
  const NEW_PIN = "482916";

  test("7. Admin creates a staff member who can sign in; deactivating ends their session", async ({ browser, playwright }) => {
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    const staffCtx = await playwright.request.newContext({ baseURL: "http://127.0.0.1:8000", extraHTTPHeaders: { Origin: "http://localhost:3000" } });
    try {
      await gotoStable(a, "/admin/users");
      await expect(a.getByTestId("staff-panel")).toBeVisible({ timeout: 20_000 });
      await a.getByRole("button", { name: "Add staff member" }).click();
      await a.getByLabel("Employee ID").fill(NEW_ID);
      await a.getByLabel("Staff name").fill("E2E Picker");
      await a.getByLabel("Staff role").selectOption("picker");
      await a.getByLabel("Staff warehouse").selectOption("wh-cbe-01");
      await a.getByLabel("Temporary secret").fill(NEW_PIN);
      await a.getByRole("button", { name: "Create account" }).click();
      await expect(a.getByTestId("staff-ok")).toContainText(NEW_ID, { timeout: 15_000 });
      await a.getByLabel("Search staff").fill(NEW_ID);
      await expect(a.getByTestId("staff-row")).toHaveCount(1);

      // The new member signs in with the temporary PIN.
      await staffCtx.get("/api/v1/auth/csrf");
      const csrf = (await staffCtx.storageState()).cookies.find((c) => c.name === "hm_csrf")?.value ?? "";
      const login = await staffCtx.post("/api/v1/auth/staff/login", {
        headers: { "X-CSRF-Token": csrf },
        data: { employeeId: NEW_ID, credential: NEW_PIN, portal: "warehouse" },
      });
      expect(login.ok(), "new staff login").toBeTruthy();
      expect((await staffCtx.get("/api/v1/auth/me")).ok()).toBeTruthy();

      // Admin deactivates them: the session ends at once.
      await a.getByLabel(`Manage ${NEW_ID}`).click();
      await a.getByRole("button", { name: "Deactivate" }).click();
      await expect(a.getByTestId("staff-row")).toContainText("Deactivated", { timeout: 15_000 });
      await expect.poll(async () => (await staffCtx.get("/api/v1/auth/me")).status(), { timeout: 15_000 }).toBe(401);
    } finally {
      await staffCtx.dispose();
      await admin.context.close();
    }
  });

  test("8. locked rules: shown as locked, and the backend refuses to break them", async ({ browser, playwright }) => {
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    const root = await staffApi(playwright, "ADM-001", "admin");
    try {
      await gotoStable(a, "/admin/users");
      await a.getByRole("button", { name: "Roles & Permissions" }).click();
      await a.getByLabel("Role", { exact: true }).selectOption("super_admin");
      await expect(a.getByTestId("locked-staff.manage")).toBeVisible({ timeout: 15_000 });
      await expect(a.getByTestId("locked-rbac.manage")).toBeVisible();
      await expect(a.getByRole("checkbox", { name: "staff.manage", exact: true })).toBeDisabled();

      // Even straight at the API, Super Admin cannot lose staff.manage.
      const grants = (await root.get("/admin/rbac/roles/super_admin")).grants as Array<{ permission: string; scope: string }>;
      const without = grants.filter((g) => g.permission !== "staff.manage").map(({ permission, scope }) => ({ permission, scope }));
      const put = await root.putRaw("/admin/rbac/roles/super_admin/grants", {
        grants: without,
        reason: "E2E: try to remove staff.manage",
      });
      expect(put.status()).toBe(409);
      expect(JSON.stringify(await put.json())).toContain("LOCKED_RULE");

      // refund.release stays Finance Manager only: the UI shows the backend's refusal.
      await a.getByLabel("Role", { exact: true }).selectOption("support_lead");
      await expect(a.getByTestId("role-grants")).toBeVisible();
      await a.getByRole("checkbox", { name: "refund.release", exact: true }).check();
      await a.getByLabel("Reason for permission change").fill("E2E: should be refused");
      await a.getByRole("button", { name: "Save permissions" }).click();
      await expect(a.getByTestId("roles-error")).toContainText(/FINANCE_MANAGER_ONLY|refund\.release/, { timeout: 15_000 });
    } finally {
      await admin.context.close();
    }
  });

  test("9. the audit log shows the actions above and filters by action", async ({ browser, playwright }) => {
    const root = await staffApi(playwright, "ADM-001", "admin");
    await root.put("/admin/settings/finance.require_different_approver", { value: false, reason: "E2E: audit trail check" });
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    try {
      await gotoStable(a, "/admin/audit");
      await expect(a.getByTestId("audit-row").first()).toBeVisible({ timeout: 20_000 });
      await a.getByLabel("Filter by action").fill("staff");
      await a.getByRole("button", { name: "Apply filters" }).click();
      await expect(a.getByTestId("audit-log")).toContainText(NEW_ID, { timeout: 15_000 });
      await expect(a.getByTestId("audit-log")).toContainText("staff.create");
      await a.getByLabel("Filter by action").fill("settings");
      await a.getByRole("button", { name: "Apply filters" }).click();
      await expect(a.getByTestId("audit-log")).toContainText("finance.require_different_approver", { timeout: 15_000 });
      await expect(a.getByTestId("audit-log")).toContainText("audit trail check");
    } finally {
      await admin.context.close();
    }
  });

  test("10. customer contact: masked in Admin; revealing needs a reason and lands in the audit log", async ({ browser, playwright }) => {
    const { phone } = await seedCustomerOrder(playwright);
    const root = await staffApi(playwright, "ADM-001", "admin");
    const sup = await staffApi(playwright, "SUP-101", "support");
    const list = (await root.get("/admin/customers")).items as Array<{ id: string; phone: string }>;
    // The list only has masked numbers: shortlist by their visible ends, then confirm with the audited reveal.
    const candidates = list.filter((c) => c.phone.startsWith(phone.slice(0, 2)) && c.phone.endsWith(phone.slice(-2)));
    expect(candidates.length, "seeded customer is in the admin list").toBeGreaterThan(0);
    expect(candidates.every((c) => !c.phone.includes(phone))).toBeTruthy();
    let mine: { id: string } | null = null;
    for (const c of candidates) {
      const r = await sup.post(`/support/customers/${c.id}/reveal-contact`, { reason: "E2E: customer asked for a callback" });
      if (String(r.phone).includes(phone)) {
        mine = c;
        break;
      }
    }
    expect(mine, "revealed number matches").toBeTruthy();

    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    try {
      await gotoStable(a, "/admin/customers");
      await expect(a.getByTestId("customer-row").first()).toBeVisible({ timeout: 20_000 });
      await expect(a.getByTestId("customers-panel")).not.toContainText(phone);
      // Super Admin has no customer.view_contact: no reveal control at all.
      await expect(a.getByRole("button", { name: "Reveal contact" })).toHaveCount(0);
    } finally {
      await admin.context.close();
    }

    // Without a reason the backend refuses.
    const noReason = await sup.postRaw(`/support/customers/${mine!.id}/reveal-contact`, { reason: "" });
    expect(noReason.ok()).toBeFalsy();

    const rows = (await root.get("/admin/audit-logs?action=customer.contact_revealed")).items as Array<{ actorId: string; reason: string }>;
    expect(rows.some((r) => r.actorId === "SUP-101" && /callback/.test(r.reason))).toBeTruthy();

    // And the Admin audit page shows it.
    const admin2 = await staffPage(browser, "admin", "ADM-001");
    try {
      await gotoStable(admin2.page, "/admin/audit");
      await admin2.page.getByLabel("Filter by action").fill("contact_revealed");
      await admin2.page.getByRole("button", { name: "Apply filters" }).click();
      await expect(admin2.page.getByTestId("audit-log")).toContainText("SUP-101", { timeout: 15_000 });
      await expect(admin2.page.getByTestId("audit-log")).not.toContainText(phone);
    } finally {
      await admin2.context.close();
    }
  });

  test("11. sample tools: reset and load shows 37/37 and net revenue; remove clears them (e2e database only)", async ({ browser }) => {
    const admin = await staffPage(browser, "admin", "ADM-001");
    const a = admin.page;
    try {
      await gotoStable(a, "/admin/settings");
      await a.getByRole("button", { name: "Reset and load samples" }).click({ timeout: 20_000 });
      await a.getByRole("button", { name: "Yes, reset and load samples" }).click();
      await expect(a.getByTestId("sample-status")).toContainText(/37\/37/, { timeout: 90_000 });
      await expect(a.getByTestId("sample-status")).toContainText(/net revenue ₹/i);

      await a.getByRole("button", { name: "Remove sample orders" }).click();
      await a.getByRole("button", { name: "Yes, remove sample orders" }).click();
      await expect(a.getByTestId("sample-status")).toContainText(/removed/i, { timeout: 60_000 });
    } finally {
      await admin.context.close();
    }
  });
});
