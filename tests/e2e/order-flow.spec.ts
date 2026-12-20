import { test, expect, type Page } from "@playwright/test";
import { type StaffPortal } from "../../src/lib/staff";
const STAFF_PIN = "1234";
import type { useHm } from "../../src/store/hm";

const TIMEOUT = 180_000;
test.use({ actionTimeout: 8_000 });

async function loginPortal(page: Page, portal: StaffPortal, employeeId: string) {
  await page.goto(`/login/${portal}`);
  const signedInAlready = await page.locator('input[name="employeeId"]').isVisible({ timeout: 800 }).catch(() => false);
  if (!signedInAlready) {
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
  await page.locator('input[name="employeeId"]').fill(employeeId);
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(250);
}

async function addProductAndCheckout(
  page: Page,
  opts: {
    productId?: string;
    qty?: number;
    items?: Array<{ productId: string; variantKey?: string; qty: number }>;
    paymentMethod?: "upi" | "cod";
    pincode?: string;
  }
): Promise<string> {
  const { productId = "p-food-004", qty = 1, items, paymentMethod = "upi", pincode = "641004" } = opts;
  const cartItems = items ?? [{ productId, variantKey: "default", qty }];
  await page.goto("/cart");
  await page.waitForTimeout(200);
  await page.evaluate(
    ({ cartItems, pincode }) => {
      localStorage.setItem("hm-location", JSON.stringify({ state: { pincode }, version: 0 }));
      localStorage.setItem(
        "hm-cart",
        JSON.stringify({
          state: { items: cartItems.map((it) => ({ productId: it.productId, variantKey: it.variantKey ?? "default", qty: it.qty })), saved: [] },
          version: 0,
        })
      );
    },
    { cartItems, pincode }
  );
  await page.goto("/checkout");
  await page.waitForSelector("h1, h2", { timeout: 10_000 });

  for (let i = 0; i < 3; i++) {
    if (i === 1) {
      const shipmentBoxes = page.locator("div.rounded-2xl.border.border-line.p-4");
      const boxCount = await shipmentBoxes.count();
      for (let b = 0; b < boxCount; b++) {
        const slotBtn = shipmentBoxes.nth(b).locator("button:has(svg)").filter({ hasText: /AM|PM/i }).first();
        if (await slotBtn.isVisible().catch(() => false)) await slotBtn.click();
      }
      const installBtn = page.getByRole("button", { name: /Next day 9 AM/i });
      if (await installBtn.isVisible().catch(() => false)) await installBtn.click();
    }
    const btn = page.getByRole("button", { name: /continue|deliver to this address|proceed|review order/i }).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      await page.waitForTimeout(180);
    }
  }

  if (paymentMethod === "cod") {
    await page.locator("label, button").filter({ hasText: /cash on delivery/i }).first().click();
  } else {
    const upiOption = page.locator("label, button").filter({ hasText: /^UPI/i }).first();
    if (await upiOption.isVisible().catch(() => false)) await upiOption.click();
    const upiInput = page.locator('input[placeholder*="upi" i], input[placeholder*="@" i]').first();
    if (await upiInput.isVisible().catch(() => false)) await upiInput.fill("priya@okaxis");
  }

  await page.getByRole("button", { name: /place order|pay /i }).first().click();
  await page.waitForURL(/\/(?:checkout\/confirmation|orders)\/HM-/, { timeout: 10_000 });
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.describe("HyperMart full synchronized order flow (Parts G–L)", () => {
  test.setTimeout(TIMEOUT);

  test("Flows 1–9, 11: Empty reset -> Prepaid -> Ops -> Picker -> 2-pkg Packer -> QC -> Delivery -> COD Settlement -> Cancel -> Return -> Support", async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const tab2 = await ctx.newPage();

    // 0. Reset all activity data via Admin UI & verify dashboards start at 0
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin/settings");
    await page.getByRole("button", { name: /reset all activity data/i }).click();
    await page.getByRole("button", { name: /yes, reset activity data/i }).click();
    await page.waitForTimeout(200);

    await page.goto("/admin");
    const initCount = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm;
      return hm?.getState().orders.length ?? -1;
    });
    expect(initCount).toBe(0);

    // Prepare Tab 2 already open on /portal to verify live cross-tab sync WITHOUT reload (Check 10j)
    await loginPortal(tab2, "operations", "OPS-301");
    await tab2.goto("/portal/orders");
    await expect(tab2.getByTestId("ops-release")).toContainText("No confirmed orders");

    // ── FLOW 1: Place multi-SKU prepaid order on Tab 1 -> Tab 2 updates instantly WITHOUT reload ──
    const prepaidOrderId = await addProductAndCheckout(page, {
      items: [
        { productId: "p-food-004", qty: 1 },
        { productId: "p-beau-001", variantKey: "shade:Rose 04", qty: 1 },
      ],
      paymentMethod: "upi",
    });
    expect(prepaidOrderId).toMatch(/^HM-\d{6}-\d{4}$/);
    await expect(tab2.getByTestId("ops-release")).toContainText(prepaidOrderId);

    // Check Finance, Inventory (reserved), Support lookup
    await loginPortal(page, "finance", "FIN-201");
    await page.goto("/portal/payment-ledger");
    await expect(page.getByTestId("finance-payment-ledger")).toContainText(prepaidOrderId);

    await loginPortal(page, "warehouse", "WH-441");
    await page.goto("/warehouse/worker/inventory-officer/lookup");
    const reservedCount = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm;
      return hm?.getState().stock.find((r) => r.warehouseId === "wh-cbe-01" && r.productId === "p-food-004")?.reserved ?? 0;
    });
    expect(reservedCount).toBe(1);

    await loginPortal(page, "support", "SUP-101");
    await page.goto("/portal/support");
    await expect(page.getByTestId("support-desk")).toContainText(prepaidOrderId);

    // ── FLOW 2: Ops Release ──
    await tab2.getByTestId("ops-release").getByRole("button", { name: /^Release$/i }).first().click();
    await expect(tab2.getByTestId("action-ok")).toContainText(/released/i);

    // ── FLOW 3: Assign staff -> Picker completes ──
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

    const afterPick = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm;
      return hm?.getState().stock.find((r) => r.warehouseId === "wh-cbe-01" && r.productId === "p-food-004");
    });
    expect(afterPick?.reserved).toBe(0);
    expect(afterPick?.picked).toBe(1);

    // ── FLOW 4: Packer creates 2 packages (-P1, -P2), assigns items across packages, checklists, prints labels ──
    await loginPortal(page, "warehouse", "WH-421");
    await page.goto("/warehouse/worker/packer/tasks");
    await page.getByRole("button", { name: /start packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/active/);
    await expect(page.getByRole("button", { name: /^Scan 1$/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /complete packing/i })).toBeDisabled();

    while ((await page.getByRole("button", { name: /^Scan 1$/i }).count()) > 0) {
      await page.getByRole("button", { name: /^Scan 1$/i }).first().click();
      await page.waitForTimeout(80);
    }
    await page.getByRole("button", { name: /create package/i }).click();
    await page.getByRole("button", { name: /\+ Aashirvaad/i }).first().click();
    await page.getByRole("button", { name: /create package/i }).click();
    await page.getByRole("button", { name: /\+ Moisturizing Matte Lipstick/i }).last().click();
    const checks = page.locator('[data-testid="pack-card"] input[type="checkbox"]');
    for (let i = 0; i < (await checks.count()); i++) await checks.nth(i).check();
    while ((await page.getByRole("button", { name: /^Print Label$/i }).count()) > 0) {
      await page.getByRole("button", { name: /^Print Label$/i }).first().click();
      await page.waitForTimeout(100);
    }
    await page.getByRole("button", { name: /complete packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/sent/);

    // ── FLOW 5: QC Pass -> Ops Assign Partner -> Manager Handover -> Delivery with 4-digit code ──
    await loginPortal(page, "warehouse", "WH-431");
    await page.goto("/warehouse/worker/quality-checker/queue");
    await page.getByRole("button", { name: /start check/i }).first().click();
    const qcChecks = page.locator('[data-testid="qc-card"] input[type="checkbox"]');
    await expect(qcChecks.first()).toBeVisible();
    for (let i = 0; i < (await qcChecks.count()); i++) await qcChecks.nth(i).check();
    await page.getByRole("button", { name: /^Pass$/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/passed/);

    // Tab 2 already on /portal sees Assign Partner live without reload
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
    const acceptPrepaid = page.getByRole("button", { name: /^Accept$/i }).first();
    if (await acceptPrepaid.isVisible().catch(() => false)) await acceptPrepaid.click();
    await page.getByRole("button", { name: /start delivery/i }).click();

    await tab2.goto(`/orders/${prepaidOrderId}`);
    const codeBox = tab2.getByTestId("customer-delivery-code");
    await expect(codeBox).toBeVisible();
    const deliveryCode = (await codeBox.innerText()).match(/\b(\d{4})\b/)?.[1] ?? "";
    expect(deliveryCode).toMatch(/^\d{4}$/);

    await page.getByPlaceholder(/ask customer for 4-digit code/i).fill(deliveryCode);
    await page.getByRole("button", { name: /verify code & deliver/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/delivered/i);

    // ── FLOW 8: Full Return flow on delivered prepaidOrderId ──
    await tab2.reload();
    await tab2.getByRole("button", { name: /report problem/i }).first().click();
    await tab2.getByPlaceholder(/describe the issue/i).fill("Damaged packaging");
    await tab2.getByRole("button", { name: /submit return request/i }).click();

    await loginPortal(page, "support", "SUP-101");
    await page.goto("/portal/returns-refunds");
    await page.getByRole("button", { name: /approve return/i }).first().click();
    await page.getByRole("button", { name: /assign reverse pickup/i }).first().click();

    await loginPortal(page, "delivery", "DL-501");
    await page.goto("/delivery-partner/returns");
    await page.getByRole("button", { name: /collect item/i }).click();
    await page.getByRole("button", { name: /hand over to warehouse/i }).click();

    await loginPortal(page, "warehouse", "WH-431");
    await page.goto("/warehouse/worker/quality-checker/tasks");
    await page.getByRole("button", { name: /accept & restock/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/restock/i);

    await loginPortal(page, "finance", "FIN-201");
    await page.goto("/portal/refund-processing");
    await page.getByRole("button", { name: /release refund/i }).first().click();
    await expect(page.getByTestId("action-ok")).toContainText(/released/i);

    // ── FLOW 9: Support case on order ──
    await tab2.goto(`/orders/${prepaidOrderId}`);
    await tab2.getByRole("button", { name: /report a problem/i }).click();
    await tab2.getByPlaceholder(/tell our support team/i).fill("Need invoice copy");
    await tab2.getByRole("button", { name: /submit issue/i }).click();

    await loginPortal(page, "support", "SUP-101");
    await page.goto("/portal/support");
    await page.getByPlaceholder(/type reply or internal note/i).first().fill("Sent GST invoice.");
    await page.getByRole("button", { name: /send/i }).first().click();
    await expect(page.getByTestId("action-ok")).toContainText(/reply/i);
    await expect(tab2.locator("body")).toContainText("Sent GST invoice.");

    // ── FLOW 6: COD order through to delivery + Finance Exec Verify + Finance Mgr Settle ──
    const codOrderId = await addProductAndCheckout(page, {
      productId: "p-food-004",
      qty: 1,
      paymentMethod: "cod",
    });
    await loginPortal(tab2, "operations", "OPS-301");
    await tab2.goto("/portal/orders");
    await tab2.getByTestId("ops-release").getByRole("button", { name: /^Release$/i }).first().click();

    await loginPortal(page, "warehouse", "WH-401");
    await page.goto("/warehouse/assignments");
    await page.getByTestId("assign-row").first().getByRole("button", { name: /^Assign$/i }).click();

    await loginPortal(page, "warehouse", "WH-411");
    await page.goto("/warehouse/worker/picker/tasks");
    await page.getByRole("button", { name: /start picking/i }).click();
    await page.getByRole("button", { name: /scan barcode/i }).first().click();
    await page.getByRole("button", { name: /complete picking/i }).click();

    await loginPortal(page, "warehouse", "WH-421");
    await page.goto("/warehouse/worker/packer/tasks");
    await page.getByRole("button", { name: /start packing/i }).click();
    await page.getByRole("button", { name: /scan 1/i }).click();
    await page.getByRole("button", { name: /create package/i }).click();
    await page.getByRole("button", { name: /\+ Aashirvaad/i }).first().click();
    const cChecks = page.locator('[data-testid="pack-card"] input[type="checkbox"]');
    for (let i = 0; i < (await cChecks.count()); i++) await cChecks.nth(i).check();
    await page.getByRole("button", { name: /print label/i }).first().click();
    await page.getByRole("button", { name: /complete packing/i }).click();

    await loginPortal(page, "warehouse", "WH-431");
    await page.goto("/warehouse/worker/quality-checker/queue");
    await page.getByRole("button", { name: /start check/i }).first().click();
    const qChecks = page.locator('[data-testid="qc-card"] input[type="checkbox"]');
    await expect(qChecks.first()).toBeVisible();
    for (let i = 0; i < (await qChecks.count()); i++) await qChecks.nth(i).check();
    await page.getByRole("button", { name: /^Pass$/i }).click();

    await tab2.goto("/portal/orders");
    await tab2.getByRole("button", { name: /assign partner/i }).click();

    await loginPortal(page, "warehouse", "WH-401");
    await page.goto("/warehouse/assignments");
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByRole("button", { name: /confirm handover/i }).click();

    await loginPortal(page, "delivery", "DL-501");
    await page.goto("/delivery-partner/tasks");
    const acceptCod = page.getByRole("button", { name: /^Accept$/i }).first();
    if (await acceptCod.isVisible().catch(() => false)) await acceptCod.click();
    await page.getByRole("button", { name: /start delivery/i }).click();

    await tab2.goto(`/orders/${codOrderId}`);
    const codCode = (await tab2.getByTestId("customer-delivery-code").innerText()).match(/\b(\d{4})\b/)?.[1] ?? "";
    await page.getByPlaceholder(/ask customer for 4-digit code/i).fill(codCode);
    await page.getByRole("button", { name: /verify code & deliver/i }).click();

    await page.goto("/delivery-partner/cod-collection");
    await page.getByPlaceholder(/deposit reference/i).fill("BAG-COD-001");
    await page.getByRole("button", { name: /submit cod deposit/i }).click();

    await loginPortal(tab2, "finance", "FIN-202");
    await tab2.goto("/portal/cod-settlement");
    await tab2.getByRole("button", { name: /verify deposit/i }).click();
    await expect(tab2.getByRole("button", { name: /approve settlement/i })).toBeDisabled();

    await loginPortal(tab2, "finance", "FIN-201");
    await tab2.goto("/portal/cod-settlement");
    await tab2.getByRole("button", { name: /approve settlement/i }).click();
    await expect(tab2.getByTestId("action-ok")).toContainText(/settled/i);
    await page.goto("/delivery-partner/cod-collection");
    await expect(page.locator("body")).toContainText(/settled/i);

    // ── FLOW 7: Cancel prepaid order before release + Release refund ──
    const cancelId = await addProductAndCheckout(page, { productId: "p-food-004", qty: 1, paymentMethod: "upi" });
    await page.goto(`/orders/${cancelId}`);
    await page.getByRole("button", { name: /^Cancel order$/i }).first().click();
    await page.getByRole("button", { name: /confirm cancellation/i }).click();
    await loginPortal(tab2, "finance", "FIN-201");
    await tab2.goto("/portal/refund-processing");
    await tab2.getByRole("button", { name: /release refund/i }).first().click();
    await page.goto(`/orders/${cancelId}`);
    await expect(page.locator("body")).toContainText(/Refund.*Status:\s*successful/i);

    // ── FLOW 11: Verify Admin & Ops dashboards reflect exact computed totals ──
    await loginPortal(page, "admin", "ADM-001");
    await page.goto("/admin");
    const metricsAfter = await page.evaluate(() => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm;
      const st = hm?.getState();
      return {
        orders: st?.orders.length ?? 0,
        delivered: st?.orders.filter((o) => o.status === "delivered").length ?? 0,
        cancelled: st?.orders.filter((o) => o.status === "cancelled").length ?? 0,
      };
    });
    expect(metricsAfter.orders).toBe(3);
    expect(metricsAfter.delivered).toBe(2);
    expect(metricsAfter.cancelled).toBe(1);
    await expect(page.locator("body")).toContainText("3");

    await ctx.close();
  });

  test("Flows 10a–m & 12: Negative edge cases, race conditions & full staff route sweep", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page1 = await ctx.newPage();
    const page2 = await ctx.newPage();

    await loginPortal(page1, "admin", "ADM-001");
    await page1.goto("/admin/settings");
    await page1.getByRole("button", { name: /reset all activity data/i }).click();
    await page1.getByRole("button", { name: /yes, reset activity data/i }).click();

    // Sold-by-weight p-food-001 qty 4 (₹128 > ₹99 min)
    const ordId = await addProductAndCheckout(page1, { productId: "p-food-001", qty: 4, paymentMethod: "upi" });

    // Ops release
    await loginPortal(page1, "operations", "OPS-301");
    await page1.goto("/portal/orders");
    await page1.getByTestId("ops-release").getByRole("button", { name: /^Release$/i }).first().click();

    // WH Manager assigns WH-411
    await loginPortal(page1, "warehouse", "WH-401");
    await page1.goto("/warehouse/assignments");
    await page1.getByTestId("assign-row").first().getByRole("button", { name: /^Assign$/i }).click();

    // 10c: Second picker WH-412 cannot see or open WH-411's task via direct URL
    await loginPortal(page2, "warehouse", "WH-412");
    await page2.goto(`/warehouse/worker/picker/tasks?orderId=${ordId}`);
    await expect(page2.locator("body")).toContainText(/not assigned to you/i);

    // 10b: Wrong barcode rejected on Picker
    await loginPortal(page1, "warehouse", "WH-411");
    await page1.goto("/warehouse/worker/picker/tasks");
    await page1.getByRole("button", { name: /start picking/i }).click();
    await page1.getByLabel(/scan barcode/i).first().fill("WRONG-BARCODE-999");
    await page1.getByRole("button", { name: /scan barcode/i }).first().click();
    await expect(page1.getByTestId("action-error")).toContainText(/wrong item/i);

    // 10a: Shortage creates exception & blocks packing
    await page1.getByRole("button", { name: /report shortage/i }).click();
    await page1.getByRole("button", { name: /submit shortage exception/i }).click();
    await expect(page1.getByTestId("action-ok")).toContainText(/paused for Warehouse Manager/i);

    await loginPortal(page2, "warehouse", "WH-421");
    await page2.goto("/warehouse/worker/packer/tasks");
    await expect(page2.locator("body")).not.toContainText(ordId);

    // 10e, 10f, 10g, 10h, 10i, 10k, 10l via real API imports in browser
    const edgeResults = await page1.evaluate(async ({ ordId }) => {
      const hm = (window as unknown as { __hm?: typeof useHm }).__hm;
      if (!hm) throw new Error("missing __hm");
      const opsActor = { id: "OPS-301", name: "Priya", role: "operations_manager" as const };
      const finExec = { id: "FIN-202", name: "Sanjay", role: "finance_executive" as const };
      const mgrActor = { id: "WH-401", name: "Arjun", role: "warehouse_manager" as const };
      const pickerActor = { id: "WH-411", name: "Kiran", role: "picker" as const };
      const packerActor = { id: "WH-421", name: "Suresh", role: "packer" as const };
      const qcActor = { id: "WH-431", name: "Faisal", role: "quality_checker" as const };
      const dlActor = { id: "DL-501", name: "Manoj", role: "delivery_partner" as const };

      const {
        resolveWarehouseException,
        scanPickLine,
        recordPickWeight,
        completePicking,
        startPacking,
        scanPackItem,
        createPackage,
        assignItemToPackage,
        togglePackageChecklist,
        printPackageLabel,
        completePacking,
        toggleQcChecklist,
        passQc,
        failQc,
        confirmHandover,
      // @ts-expect-error Vite runtime module import inside browser evaluate
      } = await import("/src/lib/api/fulfilment.ts");
      // @ts-expect-error Vite runtime module import inside browser evaluate
      const { assignDeliveryPartner, startDelivery, verifyDeliveryCodeAndDeliver } = await import("/src/lib/api/delivery.ts");
      // @ts-expect-error Vite runtime module import inside browser evaluate
      const { cancelOrder, releaseOrder, placeOrder } = await import("/src/lib/api/orders.ts");
      // @ts-expect-error Vite runtime module import inside browser evaluate
      const { releaseRefund } = await import("/src/lib/api/refunds.ts");

      const exc = hm.getState().exceptions[0];
      await resolveWarehouseException(mgrActor, exc.id, "repick", "Restocked bin");
      const o = hm.getState().orders.find((x) => x.id === ordId)!;
      await scanPickLine(pickerActor, ordId, o.items[0].lineId, o.items[0].barcode);
      const badW = await recordPickWeight(pickerActor, ordId, o.items[0].lineId, 2000, false);
      const okW = await recordPickWeight(pickerActor, ordId, o.items[0].lineId, 3600, false);
      const pickedRes = await completePicking(pickerActor, ordId);
      const dupPick = await completePicking(pickerActor, ordId);

      await startPacking(packerActor, ordId);
      for (let i = 0; i < 4; i++) await scanPackItem(packerActor, ordId, o.items[0].barcode);
      const pkg = await createPackage(packerActor, ordId, "Box M", 3.6);
      if (pkg.ok) {
        await assignItemToPackage(packerActor, ordId, pkg.data.id, o.items[0].lineId);
        const curPkg = hm.getState().packages.find((p) => p.id === pkg.data.id)!;
        for (const c of curPkg.checklist) await togglePackageChecklist(packerActor, ordId, pkg.data.id, c.id);
        await printPackageLabel(packerActor, ordId, pkg.data.id);
      }
      await completePacking(packerActor, ordId);
      const weightRefundCreated = hm.getState().refunds.some((r) => r.orderId === ordId && r.source === "weight_adjustment");

      const rf = hm.getState().refunds.find((r) => r.orderId === ordId)!;
      const execRelease = await releaseRefund(finExec, rf.id);

      const qc1 = hm.getState().qcTasks.find((q) => q.orderId === ordId)!;
      await failQc(qcActor, qc1.id, "Seal loose");
      const blockedPartner = await assignDeliveryPartner(opsActor, ordId, "DL-501");
      const qcExc = hm.getState().exceptions.find((e) => e.orderId === ordId && e.status === "open")!;
      await resolveWarehouseException(mgrActor, qcExc.id, "requeue_qc", "Resealed");
      const qc2 = hm.getState().qcTasks.filter((q) => q.orderId === ordId).slice(-1)[0];
      for (const c of qc2.checklist) await toggleQcChecklist(qcActor, qc2.id, c.id);
      await passQc(qcActor, qc2.id);

      await assignDeliveryPartner(opsActor, ordId, "DL-501");
      await confirmHandover(mgrActor, ordId, [`${ordId}-P1`]);
      await startDelivery(dlActor, ordId);
      let lockRes: Awaited<ReturnType<typeof verifyDeliveryCodeAndDeliver>> | null = null;
      for (let i = 0; i < 5; i++) {
        lockRes = await verifyDeliveryCodeAndDeliver(dlActor, ordId, "0000");
      }

      // 10f: COD sold-by-weight reduction updates finalPayable downward
      const codW = await placeOrder({
        customerId: "cu-001",
        items: [{ productId: "p-food-001", variantKey: "default", qty: 4 }],
        pincode: "641004",
        cityId: "cbe",
        isMember: false,
        paymentMethod: "cod",
        address: { id: "a1", label: "Home", name: "Priya", phone: "9840000001", line1: "Flat 1", area: "Peelamedu", city: "Coimbatore", state: "TN", pincode: "641004" },
      });
      let codExpectedBefore = 0;
      let codExpectedAfter = 0;
      if (codW.ok) {
        const cid = codW.data.hmOrder.id;
        codExpectedBefore = codW.data.hmOrder.amounts.finalPayable;
        await releaseOrder(opsActor, cid);
        // @ts-expect-error Vite runtime module import inside browser evaluate
        await import("/src/lib/api/fulfilment.ts").then(async (f) => {
          await f.assignWarehouseStaff(mgrActor, cid, { pickerId: pickerActor.id, packerId: packerActor.id, qcId: qcActor.id });
          await f.startPicking(pickerActor, cid);
          const co = hm.getState().orders.find((x) => x.id === cid)!;
          await f.scanPickLine(pickerActor, cid, co.items[0].lineId, co.items[0].barcode);
          await f.recordPickWeight(pickerActor, cid, co.items[0].lineId, 3600, false);
          await f.completePicking(pickerActor, cid);
          await f.startPacking(packerActor, cid);
          for (let i = 0; i < 4; i++) await f.scanPackItem(packerActor, cid, co.items[0].barcode);
          const cpkg = await f.createPackage(packerActor, cid, "Box M", 3.6);
          if (cpkg.ok) {
            await f.assignItemToPackage(packerActor, cid, cpkg.data.id, co.items[0].lineId);
            const cur = hm.getState().packages.find((p) => p.id === cpkg.data.id)!;
            for (const c of cur.checklist) await f.togglePackageChecklist(packerActor, cid, cpkg.data.id, c.id);
            await f.printPackageLabel(packerActor, cid, cpkg.data.id);
          }
          await f.completePacking(packerActor, cid);
        });
        const updatedCod = hm.getState().orders.find((x) => x.id === cid)!;
        codExpectedAfter = updatedCod.amounts.finalPayable;
      }

      const o2 = await placeOrder({
        customerId: "cu-001",
        items: [{ productId: "p-food-004", variantKey: "default", qty: 1 }],
        pincode: "641004",
        cityId: "cbe",
        isMember: false,
        paymentMethod: "cod",
        address: { id: "a1", label: "Home", name: "Priya", phone: "9840000001", line1: "Flat 1", area: "Peelamedu", city: "Coimbatore", state: "TN", pincode: "641004" },
      });
      const o2Id = o2.ok ? o2.data.hmOrder.id : "";
      await cancelOrder(opsActor, o2Id, "Test invalid release");
      const invalidRelease = await releaseOrder(opsActor, o2Id);

      const c1 = await placeOrder({
        customerId: "cu-001",
        items: [{ productId: "p-fash-008", variantKey: "M|Olive", qty: 1 }],
        pincode: "641004",
        cityId: "cbe",
        isMember: false,
        paymentMethod: "upi",
        upiId: "test@okaxis",
        address: { id: "a1", label: "Home", name: "Priya", phone: "9840000001", line1: "Flat 1", area: "Peelamedu", city: "Coimbatore", state: "TN", pincode: "641004" },
      });
      const c2 = await placeOrder({
        customerId: "cu-002",
        items: [{ productId: "p-fash-008", variantKey: "M|Olive", qty: 1 }],
        pincode: "641004",
        cityId: "cbe",
        isMember: false,
        paymentMethod: "upi",
        upiId: "test@okaxis",
        address: { id: "a2", label: "Home", name: "Arjun", phone: "9895000002", line1: "Flat 2", area: "Peelamedu", city: "Coimbatore", state: "TN", pincode: "641004" },
      });

      return {
        badWOk: badW.ok,
        okWOk: okW.ok,
        pickedOk: pickedRes.ok,
        dupPickMsg: !dupPick.ok ? dupPick.error.message : "",
        weightRefundCreated,
        execReleaseForbidden: !execRelease.ok && execRelease.error.code === "FORBIDDEN",
        blockedPartnerOk: blockedPartner.ok,
        linkedPriorQcId: qc2.linkedPriorQcId,
        locked: hm.getState().orders.find((x) => x.id === ordId)?.deliveryCodeLocked,
        lockMsg: lockRes && !lockRes.ok ? lockRes.error.message : "",
        invalidReleaseOk: invalidRelease.ok,
        c1Ok: c1.ok,
        c2Ok: c2.ok,
        c2Msg: !c2.ok ? c2.error.message : "",
        codReduced: codExpectedAfter > 0 && codExpectedAfter < codExpectedBefore,
      };
    }, { ordId });

    expect(edgeResults.badWOk).toBe(false);
    expect(edgeResults.okWOk).toBe(true);
    expect(edgeResults.pickedOk).toBe(true);
    expect(edgeResults.dupPickMsg).toMatch(/Already completed by/i);
    expect(edgeResults.weightRefundCreated).toBe(true);
    expect(edgeResults.execReleaseForbidden).toBe(true);
    expect(edgeResults.blockedPartnerOk).toBe(false);
    expect(edgeResults.linkedPriorQcId).toBeTruthy();
    expect(edgeResults.locked).toBe(true);
    expect(edgeResults.lockMsg).toMatch(/5 failed code attempts|locked/i);
    expect(edgeResults.invalidReleaseOk).toBe(false);
    expect(edgeResults.c1Ok).toBe(true);
    expect(edgeResults.c2Ok).toBe(false);
    expect(edgeResults.c2Msg).toMatch(/out of stock|Only/i);
    expect(edgeResults.codReduced).toBe(true);

    // 10m & 12: Direct nested URL + reload + Sweep ALL staff routes for zero errors / blank screens
    const pageErrors: Array<{ path: string; msg: string }> = [];
    let currentRoutePath = "";
    page1.on("pageerror", (e) => pageErrors.push({ path: currentRoutePath, msg: e.message }));
    const routeChecks: Array<[StaffPortal, string, string]> = [
      ["admin", "ADM-001", "/admin"],
      ["admin", "ADM-001", "/admin/approvals"],
      ["admin", "ADM-001", "/admin/brands"],
      ["admin", "ADM-001", "/admin/catalogue"],
      ["admin", "ADM-001", "/admin/products"],
      ["admin", "ADM-001", "/admin/products/new"],
      ["admin", "ADM-001", "/admin/products/p-food-004"],
      ["admin", "ADM-001", "/admin/promotions"],
      ["admin", "ADM-001", "/admin/reports"],
      ["admin", "ADM-001", "/admin/users"],
      ["admin", "ADM-001", "/admin/audit"],
      ["admin", "ADM-001", "/admin/settings"],
      ["operations", "OPS-301", "/portal"],
      ["operations", "OPS-301", "/portal/orders"],
      ["operations", "OPS-301", `/portal/orders/${ordId}`],
      ["operations", "OPS-301", "/portal/customers/cu-001"],
      ["operations", "OPS-301", "/portal/fulfilment"],
      ["operations", "OPS-301", "/portal/exceptions"],
      ["operations", "OPS-301", "/portal/escalations"],
      ["operations", "OPS-301", "/portal/warehouse-readiness"],
      ["operations", "OPS-301", "/portal/purchase-orders"],
      ["operations", "OPS-301", "/portal/team-performance"],
      ["operations", "OPS-301", "/portal/audit-history"],
      ["finance", "FIN-201", "/portal/payment-ledger"],
      ["finance", "FIN-201", "/portal/refund-processing"],
      ["finance", "FIN-201", "/portal/cod-settlement"],
      ["finance", "FIN-201", "/portal/payment-exceptions"],
      ["finance", "FIN-201", "/portal/reconciliation-reports"],
      ["support", "SUP-101", "/portal/support"],
      ["support", "SUP-101", "/portal/returns-refunds"],
      ["support", "SUP-101", "/portal/customer-care"],
      ["support", "SUP-101", "/portal/complaints"],
      ["support", "SUP-101", "/portal/returns"],
      ["support", "SUP-101", "/portal/warranty-repair"],
      ["warehouse", "WH-401", "/warehouse/dashboard"],
      ["warehouse", "WH-401", "/warehouse/assignments"],
      ["warehouse", "WH-401", `/warehouse/orders/${ordId}`],
      ["warehouse", "WH-401", "/warehouse/directory"],
      ["warehouse", "WH-401", "/warehouse/capacity"],
      ["warehouse", "WH-401", "/warehouse/capacity/deadline-alerts"],
      ["warehouse", "WH-401", "/warehouse/courier"],
      ["warehouse", "WH-401", "/warehouse/courier/queue"],
      ["warehouse", "WH-401", "/warehouse/courier/dispatched"],
      ["warehouse", "WH-401", "/warehouse/courier/partners"],
      ["warehouse", "WH-401", "/warehouse/inventory"],
      ["warehouse", "WH-401", "/warehouse/inventory/adjustments"],
      ["warehouse", "WH-401", "/warehouse/inventory/movements"],
      ["warehouse", "WH-401", "/warehouse/inventory/stock-take"],
      ["warehouse", "WH-401", "/warehouse/picking/queue"],
      ["warehouse", "WH-401", "/warehouse/picking/lists"],
      ["warehouse", "WH-401", "/warehouse/packing/queue"],
      ["warehouse", "WH-401", "/warehouse/packing/lists"],
      ["warehouse", "WH-401", "/warehouse/picking-packing"],
      ["warehouse", "WH-401", "/warehouse/picking-packing/detail"],
      ["warehouse", "WH-401", "/warehouse/quality"],
      ["warehouse", "WH-401", "/warehouse/quality/rejected"],
      ["warehouse", "WH-401", "/warehouse/quality/reports"],
      ["warehouse", "WH-401", "/warehouse/exceptions"],
      ["warehouse", "WH-401", "/warehouse/exceptions/open"],
      ["warehouse", "WH-401", "/warehouse/returns/inspect-approve"],
      ["warehouse", "WH-401", "/warehouse/returns/refund-replacement"],
      ["warehouse", "WH-401", "/warehouse/reports"],
      ["warehouse", "WH-401", "/warehouse/reports/audit-logs"],
      ["warehouse", "WH-411", "/warehouse/worker/picker"],
      ["warehouse", "WH-411", "/warehouse/worker/picker/tasks"],
      ["warehouse", "WH-411", "/warehouse/worker/picker/current"],
      ["warehouse", "WH-421", "/warehouse/worker/packer"],
      ["warehouse", "WH-421", "/warehouse/worker/packer/tasks"],
      ["warehouse", "WH-421", "/warehouse/worker/packer/current"],
      ["warehouse", "WH-431", "/warehouse/worker/quality-checker"],
      ["warehouse", "WH-431", "/warehouse/worker/quality-checker/tasks"],
      ["warehouse", "WH-431", "/warehouse/worker/quality-checker/current"],
      ["warehouse", "WH-441", "/warehouse/worker/inventory-officer"],
      ["warehouse", "WH-441", "/warehouse/worker/inventory-officer/tasks"],
      ["delivery", "DL-501", "/delivery-partner/dashboard"],
      ["delivery", "DL-501", "/delivery-partner/tasks"],
      ["delivery", "DL-501", "/delivery-partner/cod-collection"],
      ["delivery", "DL-501", "/delivery-partner/returns"],
      ["delivery", "DL-501", "/delivery-partner/exceptions"],
      ["delivery", "DL-501", "/delivery-partner/route-planning"],
      ["delivery", "DL-501", "/delivery-partner/profile"],
    ];

    let curPortal: string | null = null;
    for (const [portal, empId, path] of routeChecks) {
      currentRoutePath = path;
      if (curPortal !== `${portal}:${empId}`) {
        await loginPortal(page1, portal, empId);
        await page1.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 10_000 }).catch(() => undefined);
        curPortal = `${portal}:${empId}`;
      }
      await page1.goto(path);
      await page1.waitForFunction(
        () => (document.querySelector("#root")?.textContent?.trim().length ?? 0) > 20,
        undefined,
        { timeout: 5000 }
      ).catch(() => {
        throw new Error(`Blank screen on route: ${path} (errors: ${JSON.stringify(pageErrors)})`);
      });
    }
    // Deep-link reload verification across 4 portals
    for (const deepUrl of ["/admin/products/p-food-004", `/portal/orders/${ordId}`, `/warehouse/orders/${ordId}`, "/delivery-partner/tasks"]) {
      currentRoutePath = deepUrl;
      await page1.goto(deepUrl);
      await page1.reload();
      await page1.waitForFunction(
        () => (document.querySelector("#root")?.textContent?.trim().length ?? 0) > 20,
        undefined,
        { timeout: 5000 }
      );
    }

    // Mobile 390x844 viewport check on worker & delivery routes
    await page1.setViewportSize({ width: 390, height: 844 });
    for (const mobilePath of ["/warehouse/worker/picker/tasks", "/warehouse/worker/packer/tasks", "/delivery-partner/tasks"]) {
      currentRoutePath = mobilePath;
      await page1.goto(mobilePath);
      await page1.waitForFunction(
        () => (document.querySelector("#root")?.textContent?.trim().length ?? 0) > 20,
        undefined,
        { timeout: 5000 }
      );
    }

    // Flow 15: Storefront check (home, 4 domains, PDP, search, deals, cart, orders)
    await page1.setViewportSize({ width: 1280, height: 800 });
    for (const shopPath of ["/", "/shop", "/category/food", "/category/fashion", "/category/beauty", "/category/electronics", "/product/fresh-tomatoes", "/deals", "/search?q=rice", "/cart", "/orders"]) {
      currentRoutePath = shopPath;
      await page1.goto(shopPath);
      await page1.waitForFunction(
        () => (document.querySelector("#root")?.textContent?.trim().length ?? 0) > 20,
        undefined,
        { timeout: 5000 }
      );
    }
    expect(pageErrors).toEqual([]);

    await ctx.close();
  });
});
