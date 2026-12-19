import { expect, test, type Page } from "@playwright/test";
import { STAFF_PIN } from "../../src/lib/staff";

async function loginWarehouse(page: Page, employeeId: string) {
  await page.goto("/login/warehouse");
  const empInput = page.locator('input[name="employeeId"]');
  const signOutBtn = page.locator('button:has-text("Sign out"):visible').first();
  await expect(empInput.or(signOutBtn)).toBeVisible({ timeout: 10_000 });
  if (!(await empInput.isVisible())) {
    await signOutBtn.click();
    await expect(empInput).toBeVisible({ timeout: 10_000 });
  }
  await empInput.fill(employeeId);
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function loginPortal(page: Page, portal: string, employeeId: string) {
  await page.goto(`/login/${portal}`);
  await page.locator('input[name="employeeId"]').fill(employeeId);
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("Warehouse worker 5-page workspaces", () => {
  test.skip(process.env.VITE_DATA_SOURCE === "api", "Local-mode 5-page worker flow and navigation suite");

  test("each worker role has exactly 5 sidebar pages, deep-link reload works, and other roles are blocked", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    const roles: Array<{
      id: string;
      home: string;
      urls: string[];
      forbidden: string[];
    }> = [
      {
        id: "WH-411",
        home: "/warehouse/worker/picker/new",
        urls: [
          "/warehouse/worker/picker/my-day",
          "/warehouse/worker/picker/new",
          "/warehouse/worker/picker/active",
          "/warehouse/worker/picker/shortages",
          "/warehouse/worker/picker/completed",
        ],
        forbidden: ["/warehouse/worker/packer/to-pack", "/warehouse/dashboard"],
      },
      {
        id: "WH-421",
        home: "/warehouse/worker/packer/to-pack",
        urls: [
          "/warehouse/worker/packer/my-day",
          "/warehouse/worker/packer/to-pack",
          "/warehouse/worker/packer/active",
          "/warehouse/worker/packer/returned",
          "/warehouse/worker/packer/sent",
        ],
        forbidden: ["/warehouse/worker/picker/new", "/warehouse/quality"],
      },
      {
        id: "WH-431",
        home: "/warehouse/worker/quality-checker/queue",
        urls: [
          "/warehouse/worker/quality-checker/my-day",
          "/warehouse/worker/quality-checker/queue",
          "/warehouse/worker/quality-checker/active",
          "/warehouse/worker/quality-checker/failed",
          "/warehouse/worker/quality-checker/passed",
        ],
        forbidden: ["/warehouse/worker/packer/to-pack", "/warehouse/quality"],
      },
      {
        id: "WH-441",
        home: "/warehouse/worker/inventory-officer/receiving",
        urls: [
          "/warehouse/worker/inventory-officer/my-day",
          "/warehouse/worker/inventory-officer/receiving",
          "/warehouse/worker/inventory-officer/adjustments",
          "/warehouse/worker/inventory-officer/damaged",
          "/warehouse/worker/inventory-officer/lookup",
        ],
        forbidden: ["/warehouse/worker/picker/new", "/warehouse/inventory"],
      },
    ];

    for (const r of roles) {
      await loginWarehouse(page, r.id);
      await expect(page).toHaveURL(new RegExp(`${r.home}$`));
      await page.locator("aside:visible a[href]").first().waitFor({ state: "attached", timeout: 10_000 });

      const hrefs = await page.locator("aside:visible a[href]").evaluateAll((els) =>
        Array.from(
          new Set(
            els
              .map((el) => el.getAttribute("href"))
              .filter((h): h is string => Boolean(h))
              .filter((h) => h !== "/warehouse/worker" && h !== `/warehouse/worker/${h.split("/")[3]}`)
          )
        )
      );
      expect(hrefs).toEqual(r.urls);

      for (const url of r.urls) {
        await page.locator(`aside:visible a[href="${url}"]`).first().click();
        await expect(page).toHaveURL(new RegExp(`${url}$`));
        await expect(page.locator("h1").first()).toBeVisible();
      }

      // Deep-link + reload on last page
      await page.reload();
      await expect(page).toHaveURL(new RegExp(`${r.urls[4]}$`));
      await expect(page.locator("h1").first()).toBeVisible();

      // Blocked URLs
      for (const bad of r.forbidden) {
        await page.goto(bad);
        await expect(page.locator("body")).toContainText(/don't have access|not part of your role/i);
      }

      await page.getByRole("link", { name: "Go to my home page" }).click();
      await expect(page).toHaveURL(new RegExp(`${r.home}$`));
      await page.locator('button:has-text("Sign out"):visible').first().click();
    }

    expect(errors).toEqual([]);
  });

  test("tasks move between Picker, Packer, and QC pages including QC fail -> Returned from QC -> Re-pack -> Passed", async ({ page }) => {
    test.setTimeout(150_000);

    // 1. Place order on storefront
    await page.goto("/cart");
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      localStorage.setItem("hm-location", JSON.stringify({ state: { pincode: "641004" }, version: 0 }));
      localStorage.setItem(
        "hm-cart",
        JSON.stringify({ state: { items: [{ productId: "p-food-004", variantKey: "default", qty: 1 }], saved: [] }, version: 0 })
      );
    });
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
        await page.waitForTimeout(150);
      }
    }
    await page.locator("label, button").filter({ hasText: /cash on delivery/i }).first().click();
    await page.getByRole("button", { name: /place order|pay /i }).first().click();
    await expect(page).toHaveURL(/\/(?:checkout\/confirmation|orders)\/HM-/, { timeout: 10_000 });
    const orderId = new URL(page.url()).pathname.split("/").pop()!;

    // 2. Release in Operations & assign in Warehouse Manager
    await loginPortal(page, "operations", "OPS-301");
    await page.goto("/portal/orders");
    await page.getByTestId("ops-release").getByRole("button", { name: /^Release$/i }).first().click();
    await expect(page.getByTestId("action-ok")).toContainText(/released/i);

    await loginWarehouse(page, "WH-401");
    await page.goto("/warehouse/assignments");
    await page.getByTestId("assign-row").filter({ hasText: orderId }).getByRole("button", { name: /^Assign$/i }).click();
    await expect(page.getByTestId("action-ok")).toContainText(/team assigned/i);

    // 3. Picker: New tasks -> Start Picking -> Picking now -> Complete Picking -> Completed
    await loginWarehouse(page, "WH-411");
    await expect(page).toHaveURL(/\/warehouse\/worker\/picker\/new$/);
    await expect(page.getByTestId("pick-list")).toContainText(orderId);
    await page.getByRole("button", { name: /start picking/i }).first().click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/picker\/active/);
    await expect(page.getByTestId("pick-card")).toContainText(orderId);
    await page.getByRole("button", { name: /scan barcode/i }).first().click();
    await page.getByRole("button", { name: /complete picking/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/picker\/completed$/);
    await expect(page.getByTestId("picker-completed-list")).toContainText(orderId);

    // 4. Packer: To pack -> Start Packing -> Packing now -> Complete Packing -> Sent to QC
    await loginWarehouse(page, "WH-421");
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/to-pack$/);
    await expect(page.getByTestId("pack-queue")).toContainText(orderId);
    await page.getByRole("button", { name: /start packing/i }).first().click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/active/);
    await page.getByRole("button", { name: /^Scan 1$/i }).first().click();
    await page.getByRole("button", { name: /create package/i }).click();
    await page.locator('[data-testid="pack-card"] button', { hasText: /^\+ / }).first().click();
    const pkgChecks = page.locator('[data-testid="pack-card"] input[type="checkbox"]');
    for (let i = 0; i < (await pkgChecks.count()); i++) await pkgChecks.nth(i).check();
    await page.getByRole("button", { name: /^Print Label$/i }).first().click();
    await page.getByRole("button", { name: /complete packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/sent$/);
    await expect(page.getByTestId("packer-sent-list")).toContainText(orderId);

    // 5. QC: QC queue -> Start check -> Checking now -> Fail -> Failed
    await loginWarehouse(page, "WH-431");
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/queue$/);
    await expect(page.getByTestId("qc-queue")).toContainText(orderId);
    await page.getByRole("button", { name: /start check/i }).first().click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/active/);
    await page.getByLabel(/Reason/).fill("Seal torn on box");
    await page.getByRole("button", { name: "Fail", exact: true }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/failed$/);
    await expect(page.getByTestId("qc-failed-list")).toContainText("Seal torn on box");

    // 6. Packer: Returned from QC -> Re-pack -> Packing now -> Complete Packing -> Sent to QC
    await loginWarehouse(page, "WH-421");
    await page.goto("/warehouse/worker/packer/returned");
    await expect(page.getByTestId("packer-returned-list")).toContainText(orderId);
    await expect(page.getByTestId("packer-returned-list")).toContainText("Seal torn on box");
    await page.getByRole("button", { name: /re-pack/i }).first().click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/active/);
    await page.getByRole("button", { name: /complete packing/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/packer\/sent$/);
    await expect(page.getByTestId("packer-sent-list")).toContainText(orderId);

    // 7. QC: QC queue -> Start check -> Checking now -> Pass -> Passed with invoice
    await loginWarehouse(page, "WH-431");
    await page.goto("/warehouse/worker/quality-checker/queue");
    await page.getByRole("button", { name: /start check/i }).first().click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/active/);
    const qcChecks = page.locator('[data-testid="qc-card"] input[type="checkbox"]');
    await expect(qcChecks.first()).toBeVisible();
    for (let i = 0; i < (await qcChecks.count()); i++) await qcChecks.nth(i).check();
    await page.getByRole("button", { name: /^Pass$/i }).click();
    await expect(page).toHaveURL(/\/warehouse\/worker\/quality-checker\/passed$/);
    await expect(page.getByTestId("qc-passed-list")).toContainText(orderId);
    await expect(page.getByTestId("qc-passed-list")).toContainText(/INV-/);
  });

  test("Inventory Officer: receiving, adjustment request, damaged report, and stock lookup", async ({ page }) => {
    await loginWarehouse(page, "WH-441");
    await expect(page).toHaveURL(/\/warehouse\/worker\/inventory-officer\/receiving$/);

    await page.getByLabel("Choose SKU").selectOption({ index: 1 });
    await page.getByLabel("Receive quantity").fill("5");
    await page.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(page.getByTestId("recent-receipts-list")).toContainText("+5 units");

    await page.goto("/warehouse/worker/inventory-officer/adjustments");
    await page.getByLabel("Choose SKU").selectOption({ index: 1 });
    await page.getByLabel("Quantity delta").fill("-1");
    await page.getByLabel("Adjustment reason").fill("Damaged carton");
    await page.getByRole("button", { name: "Request Adj" }).click();
    await expect(page.getByTestId("officer-adjustments-list")).toContainText("Damaged carton");

    await page.goto("/warehouse/worker/inventory-officer/damaged");
    await expect(page.locator("h1")).toContainText(/Damaged/i);

    await page.goto("/warehouse/worker/inventory-officer/lookup");
    await expect(page.getByTestId("stock-desk")).toBeVisible();
  });
});
