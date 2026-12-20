import { expect, test, type Page } from "@playwright/test";
import {
  IS_API_MODE,
  credentialFor,
  loginStaffUi,
  seedCustomerOrder,
  staffApi,
  staffPage,
} from "./helpers/api";
import { deliveryCodeOf } from "./helpers/flow";

const row = (page: Page, testId: string, code: string, tag = "li") =>
  page.getByTestId(testId).locator(tag).filter({ hasText: code }).first();
const ok = (page: Page) => page.getByTestId("action-ok");

test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

test.describe("staff portals on the backend: sign-in and guard", () => {
  test("operations manager signs in, survives a reload, and signs out", async ({ page }) => {
    await loginStaffUi(page, "operations", "OPS-301");
    await expect(page.getByTestId("staff-id")).toHaveText("OPS-301");
    await page.reload();
    await expect(page.getByTestId("staff-chip")).toBeVisible({ timeout: 20_000 });
    const logoutDone = page
      .waitForResponse((r) => r.url().includes("/api/v1/auth/staff/logout"), { timeout: 10_000 })
      .catch(() => null);
    await page.getByRole("button", { name: /Sign out/i }).click();
    await logoutDone;
    await expect(page).toHaveURL(/\/login\/operations/);
    await page.goto("/portal");
    await expect(page).toHaveURL(/\/login\//);
  });

  test("portal guard: picker can't open Operations, partner can't open Warehouse, 5 wrong PINs lock", async ({
    browser,
    page,
  }) => {
    // A picker is not let into the Operations portal, even by typing its address.
    const picker = await staffPage(browser, "warehouse", "WH-411");
    await picker.page.goto("/portal/orders");
    await expect(picker.page).not.toHaveURL(/\/portal\/orders$/);
    await expect(picker.page.getByTestId("staff-chip")).toHaveCount(0);
    await picker.context.close();

    const partner = await staffPage(browser, "delivery", "DL-501");
    await partner.page.goto("/warehouse/dashboard");
    await expect(partner.page).not.toHaveURL(/\/warehouse\/dashboard/);
    await partner.context.close();

    // Five wrong PINs lock the account, with the backend's message.
    await page.goto("/login/warehouse");
    const good = credentialFor("WH-412");
    const wrong = good === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      await page.locator('input[name="employeeId"]').fill("WH-412");
      await page.locator('input[name="pin"]').fill(wrong);
      await page.getByRole("button", { name: /^Sign in$/ }).click();
      await expect(page.getByRole("alert")).toBeVisible({ timeout: 10_000 });
    }
    await page.locator('input[name="pin"]').fill(good);
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await expect(page.getByRole("alert")).toContainText(/lock|too many|try again/i);
    await expect(page.getByTestId("staff-chip")).toHaveCount(0);
  });

  test("live sync: a customer order appears in the Operations queue without a reload", async ({
    browser,
    playwright,
  }) => {
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/orders");
    await expect(ops.page.getByTestId("staff-chip")).toBeVisible();
    const order = await seedCustomerOrder(playwright);
    await expect(ops.page.locator("body")).toContainText(order.orderCode, { timeout: 20_000 });
    await ops.context.close();
  });
});

test.describe("operations portal on the backend", () => {
  test("unpaid online order is not releasable (PAYMENT_PENDING); COD order releases; hold and unhold", async ({
    browser,
    playwright,
  }) => {
    const unpaid = await seedCustomerOrder(playwright, { payment: "upi" });
    const cod = await seedCustomerOrder(playwright, { payment: "cod" });
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/orders");

    const unpaidRow = row(ops.page, "ops-release", unpaid.orderCode);
    await expect(unpaidRow).toBeVisible({ timeout: 20_000 });
    await expect(unpaidRow.getByTestId("payment-pending")).toHaveText("PAYMENT_PENDING");
    await expect(unpaidRow.getByRole("button", { name: "Release", exact: true })).toBeDisabled();

    // The backend refuses it too, whatever the screen says.
    const api = await staffApi(playwright, "OPS-301", "operations");
    const refused = await api.postRaw(`/operations/orders/${unpaid.orderCode}/release`);
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error.code).toBe("PAYMENT_PENDING");

    const codRow = row(ops.page, "ops-release", cod.orderCode);
    await codRow.getByRole("button", { name: "Hold", exact: true }).click();
    await codRow.getByPlaceholder(/reason/i).fill("Address check with customer");
    await codRow.getByRole("button", { name: /Confirm Hold/ }).click();
    await expect(ok(ops.page)).toContainText("on hold");
    await expect(codRow.getByRole("button", { name: "Unhold" })).toBeVisible();
    await codRow.getByRole("button", { name: "Unhold" }).click();
    await expect(ok(ops.page)).toContainText("off hold");
    await codRow.getByRole("button", { name: "Release", exact: true }).click();
    await expect(ok(ops.page)).toContainText("released");
    await expect(row(ops.page, "ops-release", cod.orderCode).getByRole("button", { name: "Release", exact: true })).toHaveCount(0);
    await ops.context.close();
  });
});

test.describe("warehouse and delivery on the backend", () => {
  test("full journey through the portals: order, release, pick, pack, QC, partner, handover, delivery", async ({
    browser,
    playwright,
  }) => {
    test.setTimeout(240_000);
    const order = await seedCustomerOrder(playwright, { payment: "cod" });
    const code = order.orderCode;

    // The customer watches the order page, signed in as the customer, the whole time.
    const customerCtx = await browser.newContext({ storageState: await order.customer.storageState() });
    const customer = await customerCtx.newPage();
    await customer.goto(`/orders/${code}`);
    await expect(customer.locator("body")).toContainText(code, { timeout: 20_000 });

    // Operations releases it.
    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/orders");
    await row(ops.page, "ops-release", code).getByRole("button", { name: "Release", exact: true }).click();
    await expect(ok(ops.page)).toContainText("released");

    // The manager assigns the picker.
    const mgr = await staffPage(browser, "warehouse", "WH-401");
    await mgr.page.goto("/warehouse/assignments");
    const assignRow = () => mgr.page.getByTestId("assign-row").filter({ hasText: code });
    await expect(assignRow()).toBeVisible({ timeout: 20_000 });
    await assignRow().getByLabel("Picker").selectOption("WH-411");
    await assignRow().getByRole("button", { name: "Assign" }).click();
    await expect(ok(mgr.page)).toContainText("assigned");

    // The picker scans and completes.
    const picker = await staffPage(browser, "warehouse", "WH-411");
    await picker.page.goto("/warehouse/worker");
    const pickCard = picker.page.getByTestId("pick-card").filter({ hasText: code });
    await expect(pickCard).toBeVisible({ timeout: 20_000 });
    await pickCard.getByRole("button", { name: "Start Picking" }).click();
    await expect(pickCard.getByRole("button", { name: "Scan Barcode" }).first()).toBeVisible({ timeout: 15_000 });
    for (const btn of await pickCard.getByRole("button", { name: /Scan Barcode|Re-verify/ }).all()) await btn.click();
    await expect(pickCard.getByRole("button", { name: "Complete Picking" })).toBeEnabled({ timeout: 15_000 });
    await pickCard.getByRole("button", { name: "Complete Picking" }).click();
    await expect(picker.page).toHaveURL(/\/warehouse\/worker\/picker\/completed/, { timeout: 15_000 });
    await expect(picker.page.getByTestId("picker-completed-list")).toContainText(code);

    // The manager assigns the packer; the packer packs.
    await expect(assignRow()).toContainText(/picked|packing/i, { timeout: 20_000 });
    await assignRow().getByLabel("Packer").selectOption("WH-421");
    await assignRow().getByRole("button", { name: "Assign" }).click();
    await expect(ok(mgr.page)).toContainText("assigned");
    const packer = await staffPage(browser, "warehouse", "WH-421");
    await packer.page.goto("/warehouse/worker");
    const packCard = packer.page.getByTestId("pack-card").filter({ hasText: code });
    await expect(packCard).toBeVisible({ timeout: 20_000 });
    await packCard.getByRole("button", { name: "Start Packing" }).click();
    await expect(packCard.getByRole("button", { name: "Create Package" })).toBeVisible({ timeout: 15_000 });
    for (const btn of await packCard.getByRole("button", { name: "Scan 1" }).all()) await btn.click();
    await packCard.getByRole("button", { name: "Create Package" }).click();
    await packCard.getByRole("button", { name: /^\+ / }).first().click();
    for (const box of await packCard.getByRole("checkbox").all()) await box.check();
    await packCard.getByRole("button", { name: "Print Label" }).click();
    await expect(packCard.getByText("Label Printed")).toBeVisible({ timeout: 15_000 });
    await expect(packCard.getByRole("button", { name: "Complete Packing" })).toBeEnabled();
    await packCard.getByRole("button", { name: "Complete Packing" }).click();
    await expect(packer.page).toHaveURL(/\/warehouse\/worker\/packer\/sent/, { timeout: 15_000 });
    await expect(packer.page.getByTestId("packer-sent-list")).toContainText(code);

    // The manager assigns QC; QC passes and the invoice is shown.
    await expect(assignRow()).toBeVisible();
    await assignRow().getByLabel("QC").selectOption("WH-431");
    await assignRow().getByRole("button", { name: "Assign" }).click();
    await expect(ok(mgr.page)).toContainText("assigned");
    const qc = await staffPage(browser, "warehouse", "WH-431");
    await qc.page.goto("/warehouse/worker/quality-checker/queue");
    const queueCard = qc.page.getByTestId("qc-card").filter({ hasText: code });
    await expect(queueCard).toBeVisible({ timeout: 15_000 });
    await queueCard.getByRole("button", { name: /Start check/i }).click();
    await expect(qc.page).toHaveURL(/\/warehouse\/worker\/quality-checker\/active/, { timeout: 15_000 });
    const qcCard = qc.page.getByTestId("qc-card").filter({ hasText: code });
    await expect(qcCard.getByRole("checkbox").first()).toBeVisible({ timeout: 15_000 });
    for (const box of await qcCard.getByRole("checkbox").all()) await box.check();
    await qcCard.getByRole("button", { name: "Pass", exact: true }).click();
    await expect(qc.page).toHaveURL(/\/warehouse\/worker\/quality-checker\/passed/, { timeout: 15_000 });
    await expect(qc.page.getByTestId("qc-passed-list")).toContainText(/INV-/);

    // Operations assigns the partner; the manager scans the package out.
    await expect(row(ops.page, "ops-release", code)).toBeVisible({ timeout: 20_000 });
    await ops.page.getByLabel(`Delivery partner for ${code}`).selectOption("DL-501");
    await ops.page.getByRole("button", { name: /Assign Partner/ }).first().click();
    await expect(ok(ops.page)).toContainText("Partner assigned");
    await mgr.page.reload();
    const handoverRow = mgr.page.getByTestId("manager-pipeline").locator("li").filter({ hasText: code }).first();
    await expect(handoverRow).toBeVisible({ timeout: 20_000 });
    for (const box of await handoverRow.getByRole("checkbox").all()) await box.check();
    await handoverRow.getByRole("button", { name: "Confirm Handover" }).click();
    await expect(ok(mgr.page)).toContainText("handed over");

    // The partner accepts, starts, enters the customer's code and the COD amount.
    const partner = await staffPage(browser, "delivery", "DL-501");
    await partner.page.goto("/delivery-partner/tasks");
    await expect(partner.page.getByTestId("delivery-hub")).toBeVisible();
    const task = partner.page.getByTestId("delivery-hub").locator("li").filter({ hasText: code }).first();
    // The handover scan accepts the assignment, so the partner goes straight to Start Delivery.
    await task.getByRole("button", { name: /Start Delivery/ }).click();
    await expect(task.getByPlaceholder(/4-digit code/i)).toBeVisible({ timeout: 15_000 });
    await task.getByPlaceholder(/4-digit code/i).fill(await deliveryCodeOf(order));
    await task.getByRole("button", { name: /Verify Code/ }).click();
    await expect(partner.page.getByTestId("action-ok")).toContainText("delivered");

    // The customer's open page says Delivered without a reload.
    await expect(customer.locator("body")).toContainText(/Delivered/i, { timeout: 30_000 });
    for (const c of [ops, mgr, picker, packer, qc, partner]) await c.context.close();
    await customerCtx.close();
  });
});
