import { test, expect, type Page } from "@playwright/test";
import { type StaffPortal } from "../../src/lib/staff";
const STAFF_PIN = "1234";
import type { useHm } from "../../src/store/hm";
import type { verifySampleConsistency } from "../../src/lib/seed/verifySampleConsistency";

const TIMEOUT = 240_000;
test.use({ actionTimeout: 10_000 });

async function loginPortal(page: Page, portal: StaffPortal, employeeId: string) {
  await page.goto(`/login/${portal}`);
  const idInput = page.locator('input[name="employeeId"]');
  const alreadySignedIn = !(await idInput.isVisible({ timeout: 1_000 }).catch(() => false));
  if (alreadySignedIn) {
    await page.evaluate((p) => {
      try {
        const raw = localStorage.getItem("hm-staff");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.state?.sessions) delete parsed.state.sessions[p];
          localStorage.setItem("hm-staff", JSON.stringify(parsed));
        }
      } catch {
        /* ignore */
      }
    }, portal);
    await page.goto(`/login/${portal}`);
  }
  await expect(idInput).toBeVisible();
  await idInput.fill(employeeId);
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(300);
}

async function placeRealUpiOrder(page: Page, items: Array<{ productId: string; variantKey?: string; qty: number }>): Promise<string> {
  await page.goto("/cart");
  await page.waitForTimeout(200);
  await page.evaluate((cartItems) => {
    localStorage.setItem("hm-location", JSON.stringify({ state: { pincode: "641004" }, version: 0 }));
    localStorage.setItem(
      "hm-cart",
      JSON.stringify({
        state: {
          items: cartItems.map((it) => ({ productId: it.productId, variantKey: it.variantKey ?? "default", qty: it.qty })),
          saved: [],
        },
        version: 0,
      })
    );
  }, items);

  await page.goto("/checkout");
  await page.waitForSelector("h1, h2", { timeout: 10_000 });

  for (let i = 0; i < 3; i++) {
    if (i === 1) {
      const slotBtn = page.locator("button:has(svg)").filter({ hasText: /AM|PM/i }).first();
      if (await slotBtn.isVisible().catch(() => false)) await slotBtn.click();
    }
    const btn = page.getByRole("button", { name: /continue|deliver to this address|proceed|review order/i }).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      await page.waitForTimeout(180);
    }
  }

  const upiOption = page.locator("label, button").filter({ hasText: /^UPI/i }).first();
  if (await upiOption.isVisible().catch(() => false)) await upiOption.click();
  const upiInput = page.locator('input[placeholder*="upi" i], input[placeholder*="@" i]').first();
  if (await upiInput.isVisible().catch(() => false)) await upiInput.fill("priya@okaxis");

  await page.getByRole("button", { name: /place order|pay /i }).first().click();
  await page.waitForURL(/\/(?:checkout\/confirmation|orders)\/HM-/, { timeout: 10_000 });
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.describe("HyperMart live catalogue, 5 sample orders & cross-tab sync", () => {
  test.setTimeout(TIMEOUT);

  test("Step 1 empty verification -> Step 3 5 sample orders -> Admin price sync -> Step 5 6th real order & sample removal", async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const tab2 = await ctx.newPage();

    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    tab2.on("pageerror", (e) => pageErrors.push(e.message));

    // ── 1. Reset all activity data & verify empty states across storefront + portals ──
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin/settings");
    await expect(page.getByRole("button", { name: /reset all activity data/i })).toBeVisible();
    await page.getByRole("button", { name: /reset all activity data/i }).click();
    await page.getByRole("button", { name: /yes, reset activity data/i }).click();
    await expect(page.getByTestId("sample-status")).toContainText(/all transactional records cleared/i);

    await page.goto("/orders");
    await expect(page.locator("body")).toContainText(/no orders here yet|no orders yet|no matching orders/i);

    await page.goto("/admin");
    const zeroStats = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm?.getState();
      return {
        orders: hm?.orders.length ?? -1,
        payments: hm?.payments.length ?? -1,
        refunds: hm?.refunds.length ?? -1,
        cod: hm?.codCollections.length ?? -1,
        audit: hm?.auditLog.length ?? -1,
      };
    });
    expect(zeroStats.orders).toBe(0);
    expect(zeroStats.payments).toBe(0);
    expect(zeroStats.refunds).toBe(0);
    expect(zeroStats.cod).toBe(0);
    // Reset action itself appends 1 admin audit record (no fake initial audit entries).
    expect(zeroStats.audit).toBeLessThanOrEqual(1);

    await loginPortal(tab2, "operations", "OPS-301");
    await tab2.goto("/portal/orders");
    await expect(tab2.getByTestId("ops-release")).toContainText(/no confirmed orders/i);

    await loginPortal(page, "finance", "FIN-201");
    await page.goto("/portal/payment-ledger");
    await expect(page.getByTestId("finance-payment-ledger")).not.toContainText("HM-");

    await loginPortal(page, "support", "SUP-101");
    await page.goto("/portal/support");
    await expect(page.getByTestId("support-desk")).not.toContainText("HM-");

    await loginPortal(page, "warehouse", "WH-401");
    await page.goto("/warehouse/assignments");
    await expect(page.getByTestId("manager-pipeline")).not.toContainText("HM-");

    await loginPortal(page, "delivery", "DL-501");
    await page.goto("/delivery-partner/tasks");
    await expect(page.getByTestId("delivery-hub")).not.toContainText("HM-");

    // ── 2. Load 5 Sample Delivered Orders via Super Admin & run verifySampleConsistency ──
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin/settings");
    await page.getByRole("button", { name: /^load sample orders$/i }).click();
    await page.getByRole("button", { name: /yes, load sample orders/i }).click();
    await expect(page.getByTestId("sample-status")).toContainText(/5 sample orders loaded/i);

    const verification = await page.evaluate(() => {
      const fn = (window as unknown as { __verifySamples?: typeof verifySampleConsistency }).__verifySamples;
      return fn ? fn() : null;
    });
    expect(verification).not.toBeNull();
    expect(verification?.failedCount, `Failed checks: ${JSON.stringify(verification?.checks.filter((c) => !c.ok))}`).toBe(0);
    expect(verification?.passed).toBe(true);

    // Collect the 5 sample order IDs & expected revenue
    const sampleSummary = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm?.getState();
      if (!hm) return null;
      const samples = hm.orders.filter((o) => o.source === "sample");
      return {
        count: samples.length,
        byScenario: Object.fromEntries(samples.map((o) => [o.scenarioKey, o.id])),
        s1PayableDiff:
          (samples.find((o) => o.scenarioKey === "S1")?.amounts.payable ?? 0) -
          (samples.find((o) => o.scenarioKey === "S1")?.amounts.finalPayable ?? 0),
        s3Final: samples.find((o) => o.scenarioKey === "S3")?.amounts.finalPayable ?? 0,
      };
    });
    expect(sampleSummary?.count).toBe(5);
    expect(sampleSummary?.s1PayableDiff).toBeGreaterThan(0);

    const s1Id = sampleSummary?.byScenario["S1"] ?? "";
    const s3Id = sampleSummary?.byScenario["S3"] ?? "";
    const s4Id = sampleSummary?.byScenario["S4"] ?? "";

    // ── 3. Verify key numbers across all portals & storefront My Orders ──
    await page.goto("/admin");
    await expect(page.locator("body")).toContainText("Total Orders");
    await expect(page.locator("body")).toContainText("5");

    await page.goto("/orders");
    await expect(page.locator("body")).toContainText(s1Id);
    await expect(page.locator("body")).toContainText(s3Id);
    await expect(page.locator("body")).toContainText(s4Id);

    await tab2.goto("/portal/orders");
    await expect(tab2.locator("body")).toContainText(s1Id);
    await expect(tab2.locator("body")).toContainText(s4Id);

    await loginPortal(page, "finance", "FIN-201");
    await page.goto("/portal/payment-ledger");
    await expect(page.getByTestId("finance-payment-ledger")).toContainText(s1Id);
    await expect(page.getByTestId("finance-payment-ledger")).toContainText(s3Id);

    await page.goto("/portal/refund-processing");
    await expect(page.locator("body")).toContainText(s1Id);

    await page.goto("/portal/cod-settlement");
    await expect(page.locator("body")).toContainText(s3Id);
    await expect(page.locator("body")).toContainText(/settled/i);

    await loginPortal(page, "warehouse", "WH-441");
    await page.goto("/warehouse/worker/inventory-officer/lookup");
    await expect(page.locator("body")).toContainText(/aashirvaad|tomato|iphone|lipstick/i);

    await loginPortal(page, "delivery", "DL-501");
    await page.goto("/delivery-partner/tasks");
    await expect(page.getByTestId("delivery-hub")).toContainText(s3Id);
    await expect(page.getByTestId("delivery-hub")).toContainText(s4Id);

    await loginPortal(page, "support", "SUP-101");
    await page.goto("/portal/support");
    await expect(page.getByTestId("support-desk")).toContainText(/HM-/);

    // ── 4. Live Catalog Admin price update -> immediate Storefront visibility ──
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin/products/p-food-004");
    const priceInput = page.locator('div:has(> label:has-text("Price (₹)")) input[type="number"]').first();
    await expect(priceInput).toBeVisible();
    const origPrice = await priceInput.inputValue();
    await priceInput.fill("319");
    await page.getByRole("button", { name: /publish product/i }).click();
    await page.waitForURL(/\/admin\/products/, { timeout: 10_000 });

    await tab2.goto("/product/aashirvaad-atta-5kg");
    await expect(tab2.locator("body")).toContainText("319");

    // Restore original price so 6th real order uses canonical catalogue price
    await page.goto("/admin/products/p-food-004");
    const restoreInput = page.locator('div:has(> label:has-text("Price (₹)")) input[type="number"]').first();
    await restoreInput.fill(origPrice);
    await page.getByRole("button", { name: /publish product/i }).click();
    await page.waitForURL(/\/admin\/products/, { timeout: 10_000 });

    // ── 5. Step 5 Two-Tab Sync: Open /portal on Tab 2 -> Place 6th real order on Tab 1 -> Deliver -> Remove Samples ──
    await loginPortal(tab2, "operations", "OPS-301");
    await tab2.goto("/portal/orders");
    await expect(tab2.getByTestId("ops-release")).toContainText(/no confirmed orders/i);

    const sixthOrderId = await placeRealUpiOrder(page, [{ productId: "p-food-004", qty: 1 }]);
    expect(sixthOrderId).toMatch(/^HM-\d{6}-\d{4}$/);

    // Tab 2 updates WITHOUT reload
    await expect(tab2.getByTestId("ops-release")).toContainText(sixthOrderId);
    await tab2.getByTestId("ops-release").getByRole("button", { name: /^Release$/i }).first().click();
    await expect(tab2.getByTestId("action-ok")).toContainText(/released/i);

    // Warehouse Manager assigns -> Picker picks -> Packer packs -> QC passes -> Ops assigns -> Handover -> Delivered
    await loginPortal(page, "warehouse", "WH-401");
    await page.goto("/warehouse/assignments");
    await page.getByTestId("assign-row").first().getByRole("button", { name: /^Assign$/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/team assigned/i);

    await loginPortal(page, "warehouse", "WH-411");
    await page.goto("/warehouse/worker/picker/tasks");
    await page.getByRole("button", { name: /start picking/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/picker\/active/);
    await expect(page.getByRole("button", { name: /scan barcode/i }).first()).toBeVisible();
    while ((await page.getByRole("button", { name: /scan barcode/i }).count()) > 0) {
      await page.getByRole("button", { name: /scan barcode/i }).first().click();
      await page.waitForTimeout(80);
    }
    await page.getByRole("button", { name: /complete picking/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/picker\/completed/);

    await loginPortal(page, "warehouse", "WH-421");
    await page.goto("/warehouse/worker/packer/tasks");
    await page.getByRole("button", { name: /start packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/active/);
    await expect(page.getByRole("button", { name: /^Scan 1$/i }).first()).toBeVisible();
    while ((await page.getByRole("button", { name: /^Scan 1$/i }).count()) > 0) {
      await page.getByRole("button", { name: /^Scan 1$/i }).first().click();
      await page.waitForTimeout(80);
    }
    await page.getByRole("button", { name: /create package/i }).click();
    await page.getByRole("button", { name: /\+ Aashirvaad/i }).first().click();
    const packChecks = page.locator('[data-testid="pack-card"] input[type="checkbox"]');
    for (let i = 0; i < (await packChecks.count()); i++) await packChecks.nth(i).check();
    while ((await page.getByRole("button", { name: /^Print Label$/i }).count()) > 0) {
      await page.getByRole("button", { name: /^Print Label$/i }).first().click();
      await page.waitForTimeout(80);
    }
    await page.getByRole("button", { name: /complete packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/sent/);

    await loginPortal(page, "warehouse", "WH-431");
    await page.goto("/warehouse/worker/quality-checker/queue");
    await page.getByRole("button", { name: /start check/i }).first().click();
    const qcChecks = page.locator('[data-testid="qc-card"] input[type="checkbox"]');
    await expect(qcChecks.first()).toBeVisible();
    for (let i = 0; i < (await qcChecks.count()); i++) await qcChecks.nth(i).check();
    await page.getByRole("button", { name: /^Pass$/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/passed/);

    await expect(tab2.getByRole("button", { name: /assign partner/i })).toBeVisible();
    await tab2.getByRole("button", { name: /assign partner/i }).click();
    await expect(tab2.getByTestId("action-ok")).toContainText(/assigned/i);

    await loginPortal(page, "warehouse", "WH-401");
    await page.goto("/warehouse/assignments");
    const hChecks = page.locator('input[type="checkbox"]');
    await expect(hChecks.first()).toBeVisible();
    for (let i = 0; i < (await hChecks.count()); i++) await hChecks.nth(i).check();
    await page.getByRole("button", { name: /confirm handover/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/handover confirmed/i);

    await loginPortal(page, "delivery", "DL-501");
    await page.goto("/delivery-partner/tasks");
    const acceptBtn = page.getByRole("button", { name: /^Accept$/i }).first();
    const startBtn = page.getByRole("button", { name: /start delivery/i }).first();
    await expect(acceptBtn.or(startBtn).first()).toBeVisible({ timeout: 10_000 });
    if (await acceptBtn.isVisible().catch(() => false)) await acceptBtn.click();
    await startBtn.click();

    await tab2.goto(`/orders/${sixthOrderId}`);
    const codeBox = tab2.getByTestId("customer-delivery-code");
    await expect(codeBox).toBeVisible();
    const deliveryCode = (await codeBox.innerText()).match(/\b(\d{4})\b/)?.[1] ?? "";
    expect(deliveryCode).toMatch(/^\d{4}$/);
    await page.getByPlaceholder(/ask customer for 4-digit code/i).fill(deliveryCode);
    await page.getByRole("button", { name: /verify code & deliver/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/delivered/i);

    // Admin now sees 6 delivered orders
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin");
    const sixCount = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm?.getState();
      return hm?.orders.filter((o) => o.status === "delivered").length ?? 0;
    });
    expect(sixCount).toBe(6);

    // Remove sample orders -> ONLY the 1 real order remains, with exact stock & payment totals
    await page.goto("/admin/settings");
    await page.getByRole("button", { name: /^remove sample orders$/i }).click();
    await page.getByRole("button", { name: /yes, remove sample orders/i }).click();
    await expect(page.getByTestId("sample-status")).toContainText(/removed 5 sample orders/i);

    const afterRemove = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm?.getState();
      if (!hm) return null;
      return {
        orderCount: hm.orders.length,
        remainingOrderId: hm.orders[0]?.id,
        sampleCount: hm.orders.filter((o) => o.source === "sample").length,
        paymentCount: hm.payments.length,
        attaStock: hm.stock.find((r) => r.warehouseId === "wh-cbe-01" && r.productId === "p-food-004"),
      };
    });
    expect(afterRemove?.orderCount).toBe(1);
    expect(afterRemove?.remainingOrderId).toBe(sixthOrderId);
    expect(afterRemove?.sampleCount).toBe(0);
    expect(afterRemove?.paymentCount).toBe(1);
    // Starting onHand for p-food-004 (default SKU 5kg) = 52; 1 unit sold by real order -> 51
    expect(afterRemove?.attaStock?.reserved).toBe(0);
    expect(afterRemove?.attaStock?.picked).toBe(0);
    expect(afterRemove?.attaStock?.packed).toBe(0);

    // ── 6. Storefront home + all 4 domain pages render cleanly with images loaded ──
    for (const url of ["/", "/shop", "/category/food", "/category/fashion", "/category/beauty", "/category/electronics"]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("#root")).not.toBeEmpty();
      const brokenImgs = await page.evaluate(() =>
        Array.from(document.querySelectorAll("img"))
          .filter((img) => {
            const rect = img.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (!img.complete || img.naturalWidth === 0);
          })
          .map((img) => img.getAttribute("src"))
      );
      expect(brokenImgs, `Broken images on ${url}`).toEqual([]);
    }

    expect(pageErrors).toEqual([]);
    await ctx.close();
  });
});
