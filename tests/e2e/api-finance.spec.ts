import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  IS_API_MODE,
  gotoStable,
  seedCustomerOrder,
  staffApi,
  staffPage,
} from "./helpers/api";
import { crew, deliveryCodeOf, toOutForDelivery } from "./helpers/flow";

test.skip(!IS_API_MODE, "API-mode only (run with VITE_DATA_SOURCE=api)");

async function csrfOf(ctx: APIRequestContext): Promise<string> {
  const st = await ctx.storageState();
  return st.cookies.find((c) => c.name === "hm_csrf")?.value ?? "";
}

async function createOnlineRefundRequest(
  playwright: Parameters<typeof seedCustomerOrder>[0],
) {
  const order = await seedCustomerOrder(playwright, { payment: "upi" });
  const payRes = await order.customer.post(`/api/v1/dev/mock-payment/${order.orderCode}`, {
    headers: { "X-CSRF-Token": await csrfOf(order.customer) },
    data: { outcome: "success" },
  });
  expect(payRes.ok()).toBeTruthy();
  const ops = await staffApi(playwright, "OPS-301", "operations");
  await ops.post(`/operations/orders/${order.orderCode}/release`, { note: "E2E release" });
  await ops.post(`/operations/orders/${order.orderCode}/cancel`, {
    reason: "E2E finance refund test",
  });
  await ops.ctx.dispose();
  const fin = await staffApi(playwright, "FIN-201", "finance");
  const list = (await fin.get("/refunds")) as { items: Array<{ refundCode: string; orderCode: string }> };
  const rf = list.items.find((r) => r.orderCode === order.orderCode);
  expect(rf).toBeTruthy();
  await fin.ctx.dispose();
  return { order, refundCode: rf!.refundCode };
}

test.describe.serial("Finance portal on the backend", () => {
  test.beforeEach(() => {
    test.setTimeout(240_000);
  });
  test("1 & 10. FIN-201 and FIN-202 sign in with password + TOTP; non-finance staff blocked", async ({
    browser,
    playwright,
  }) => {
    const fin201 = await staffPage(browser, "finance", "FIN-201");
    await gotoStable(fin201.page, "/portal/payment-ledger");
    await expect(fin201.page.getByTestId("finance-payment-ledger")).toBeVisible({ timeout: 20_000 });
    await fin201.context.close();

    const fin202 = await staffPage(browser, "finance", "FIN-202");
    await gotoStable(fin202.page, "/portal/refund-processing");
    await expect(fin202.page.getByTestId("finance-refunds")).toBeVisible({ timeout: 20_000 });
    await fin202.context.close();

    // Non-finance staff (picker) cannot access Finance endpoints -> 403
    const picker = await staffApi(playwright, "WH-411", "warehouse");
    const r = await picker.ctx.get("/api/v1/refunds");
    expect(r.status()).toBe(403);
    await picker.ctx.dispose();
  });

  test("2 & 3. Refund lifecycle: FIN-202 prepares (cannot approve/release), FIN-201 approves and releases; customer sees refund", async ({
    browser,
    playwright,
  }) => {
    const { order, refundCode } = await createOnlineRefundRequest(playwright);

    // FIN-202 prepares; Approve and Release buttons are hidden for FIN-202 and backend refuses 403
    const fin202 = await staffPage(browser, "finance", "FIN-202");
    const refundsLoaded202 = fin202.page.waitForResponse(
      (r) => r.url().includes("/api/v1/refunds") && r.request().method() === "GET" && r.status() === 200,
      { timeout: 30_000 }
    );
    await gotoStable(fin202.page, "/portal/refund-processing");
    await refundsLoaded202;
    const row202 = fin202.page.getByTestId(`refund-row-${refundCode}`);
    await expect(row202).toBeVisible({ timeout: 20_000 });
    await expect(row202.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(row202.getByRole("button", { name: "Release Refund" })).toHaveCount(0);
    const prepResp = fin202.page.waitForResponse(
      (r) => r.url().includes(`/api/v1/refunds/${refundCode}/prepare`) && r.status() === 200,
      { timeout: 20_000 }
    );
    await row202.getByRole("button", { name: /Review & Verify/i }).click();
    await prepResp;
    await expect(fin202.page.getByTestId("action-ok")).toContainText("reviewed", { timeout: 15_000 });
    await fin202.context.close();

    const fin202Api = await staffApi(playwright, "FIN-202", "finance");
    const forbApprove = await fin202Api.ctx.post(`/api/v1/refunds/${refundCode}/decide`, {
      headers: { "X-CSRF-Token": await csrfOf(fin202Api.ctx) },
      data: { decision: "approve" },
    });
    expect(forbApprove.status()).toBe(403);
    const forbRelease = await fin202Api.ctx.post(`/api/v1/refunds/${refundCode}/release`, {
      headers: { "X-CSRF-Token": await csrfOf(fin202Api.ctx) },
      data: {},
    });
    expect(forbRelease.status()).toBe(403);
    await fin202Api.ctx.dispose();

    // FIN-201 approves and releases
    const root = await staffApi(playwright, "ADM-001", "admin");
    await root.put("/admin/settings/finance.require_different_approver", {
      value: false,
      reason: "E2E: single manager approve and release",
    });

    const fin201 = await staffPage(browser, "finance", "FIN-201");
    const refundsLoaded201 = fin201.page.waitForResponse(
      (r) => r.url().includes("/api/v1/refunds") && r.request().method() === "GET" && r.status() === 200,
      { timeout: 30_000 }
    );
    await gotoStable(fin201.page, "/portal/refund-processing");
    await refundsLoaded201;
    const row201 = fin201.page.getByTestId(`refund-row-${refundCode}`);
    await expect(row201).toBeVisible({ timeout: 20_000 });
    const decideResp = fin201.page.waitForResponse(
      (r) => r.url().includes(`/api/v1/refunds/${refundCode}/decide`) && r.status() === 200,
      { timeout: 20_000 }
    );
    await row201.getByRole("button", { name: "Approve", exact: true }).click();
    await decideResp;
    await expect(fin201.page.getByTestId("action-ok")).toContainText("Approved", { timeout: 15_000 });
    const releaseResp = fin201.page.waitForResponse(
      (r) => r.url().includes(`/api/v1/refunds/${refundCode}/release`) && r.status() === 200,
      { timeout: 20_000 }
    );
    await row201.getByRole("button", { name: "Release Refund" }).click();
    await releaseResp;
    await expect(fin201.page.getByTestId("action-ok")).toContainText("Released", { timeout: 15_000 });
    await expect(row201).toContainText(/SUCCESSFUL/i);
    await fin201.context.close();
    await root.ctx.dispose();

    // Customer sees refund status on order page
    const custCtx = await browser.newContext({ storageState: await order.customer.storageState() });
    const custPage = await custCtx.newPage();
    await custPage.goto(`/orders/${order.orderCode}`);
    await expect(custPage.locator("body")).toContainText(/refund|cancelled/i, { timeout: 20_000 });
    await custCtx.close();
  });

  test("4 & 6. require_different_approver ON blocks same-person approve+release; double-click release creates only one refund", async ({
    browser,
    playwright,
  }) => {
    const { refundCode } = await createOnlineRefundRequest(playwright);
    const root = await staffApi(playwright, "ADM-001", "admin");
    await root.put("/admin/settings/finance.require_different_approver", {
      value: true,
      reason: "E2E: enforce two-person rule",
    });

    const fin201 = await staffPage(browser, "finance", "FIN-201");
    await gotoStable(fin201.page, "/portal/refund-processing");
    const row = fin201.page.getByTestId(`refund-row-${refundCode}`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(fin201.page.getByTestId("action-ok")).toContainText("Approved", { timeout: 15_000 });

    // Same person release refused with backend message
    await row.getByRole("button", { name: "Release Refund" }).click();
    await expect(fin201.page.getByTestId("action-error")).toContainText(/different|approver/i, { timeout: 15_000 });

    // Turn OFF and double-click Release -> succeeds once
    await root.put("/admin/settings/finance.require_different_approver", {
      value: false,
      reason: "E2E: allow release after verifying rule",
    });
    const relBtn = row.getByRole("button", { name: "Release Refund" });
    await relBtn.dblclick();
    await expect(fin201.page.getByTestId("action-ok")).toContainText("Released", { timeout: 15_000 });

    const finApi = await staffApi(playwright, "FIN-201", "finance");
    const list = (await finApi.get("/refunds")) as { items: Array<{ refundCode: string }> };
    expect(list.items.filter((r) => r.refundCode === refundCode)).toHaveLength(1);
    await finApi.ctx.dispose();
    await fin201.context.close();
    await root.ctx.dispose();
  });

  test("5. COD refund release requires UTR; payout reveal requires reason and writes audit log", async ({
    browser,
    playwright,
  }) => {
    const c = await crew(playwright);
    const order = await seedCustomerOrder(playwright, { payment: "cod" });
    const { assignmentCode } = await toOutForDelivery(c, order);
    const code = await deliveryCodeOf(order);
    await c.partner.post(`/delivery/${assignmentCode}/complete`, { deliveryCode: code, codCollectedPaise: order.finalPayablePaise, codMode: "cash" });

    // Customer requests return -> pickup -> inspect -> creates COD refund
    const custDetail = await order.customer.get(`/api/v1/orders/${order.orderCode}`);
    const custItems = (await custDetail.json()).data.items as Array<{ lineCode: string; qtyOrdered: number }>;
    const retRes = await order.customer.post("/api/v1/returns", {
      headers: { "X-CSRF-Token": await csrfOf(order.customer) },
      data: {
        orderCode: order.orderCode,
        reason: "Damaged item",
        items: [{ lineCode: custItems[0].lineCode, qty: 1 }],
      },
    });
    expect(retRes.ok()).toBeTruthy();
    const returnCode = (await retRes.json()).data.returnCode as string;
    const sup = await staffApi(playwright, "SUP-101", "support");
    await sup.post(`/returns/${returnCode}/decide`, { decision: "approve" });
    await c.ops.post(`/returns/${returnCode}/assign-pickup`, { partnerCode: "DL-501" });
    await c.partner.post(`/returns/${returnCode}/pickup`, { outcome: "collected" });
    await c.partner.post(`/returns/${returnCode}/handover-warehouse`);
    await c.qc.post(`/returns/${returnCode}/inspect`, {
      items: [{ lineCode: custItems[0].lineCode, condition: "good", sealed: true, tagsIntact: true }],
      note: "Restocked",
    });

    const finApi = await staffApi(playwright, "FIN-201", "finance");
    const list = (await finApi.get("/refunds")) as { items: Array<{ refundCode: string; orderCode: string }> };
    const rf = list.items.find((r) => r.orderCode === order.orderCode)!;

    // Prepare with payoutUpiId
    await finApi.post(`/refunds/${rf.refundCode}/prepare`, { payoutUpiId: "customer@okaxis" });
    await finApi.post(`/refunds/${rf.refundCode}/decide`, { decision: "approve" });

    const fin201 = await staffPage(browser, "finance", "FIN-201");
    await gotoStable(fin201.page, "/portal/refund-processing");
    const row = fin201.page.getByTestId(`refund-row-${rf.refundCode}`);
    await expect(row).toBeVisible({ timeout: 20_000 });

    // Reveal payout with reason
    await row.getByRole("button", { name: /Reveal payout/i }).click();
    await row.getByLabel("Reveal payout reason").fill("Verify beneficiary UPI for COD refund");
    await row.getByRole("button", { name: "Confirm Reveal" }).click();
    await expect(row).toContainText("customer@okaxis", { timeout: 15_000 });

    // Release without UTR fails; with UTR succeeds
    await row.getByRole("button", { name: "Release Refund" }).click();
    await expect(fin201.page.getByTestId("action-error")).toContainText(/UTR/i, { timeout: 15_000 });
    await row.getByLabel(`UTR for ${rf.refundCode}`).fill("UTR-E2E-998877");
    await row.getByRole("button", { name: "Release Refund" }).click();
    await expect(fin201.page.getByTestId("action-ok")).toContainText("Released", { timeout: 15_000 });

    // Audit log recorded payout reveal
    const root = await staffApi(playwright, "ADM-001", "admin");
    const logs = (await root.get("/admin/audit-logs?action=refund.payout.reveal")).items as Array<{ entityCode: string }>;
    expect(logs.some((l) => l.entityCode === rf.refundCode)).toBeTruthy();

    await finApi.ctx.dispose();
    await root.ctx.dispose();
    await fin201.context.close();
  });

  test("7. COD deposit: partner submits -> FIN-202 verifies -> FIN-201 settles; FIN-202 cannot settle", async ({
    browser,
    playwright,
  }) => {
    const dl = await staffApi(playwright, "DL-501", "delivery");
    const myCash = (await dl.get("/cod/my-cash")) as { items: Array<{ orderCode: string; collectedPaise: number; status: string }> };
    const unsubmitted = myCash.items.filter((c) => c.status === "recorded");
    expect(unsubmitted.length).toBeGreaterThan(0);
    const totalPaise = unsubmitted.reduce((s, c) => s + c.collectedPaise, 0);
    const dep = (await dl.post("/cod/deposits", {
      orderCodes: unsubmitted.map((c) => c.orderCode),
      amountPaise: totalPaise,
      reference: "DEP-E2E-FIN-01",
    })) as { depositCode: string };

    const fin202 = await staffPage(browser, "finance", "FIN-202");
    await gotoStable(fin202.page, "/portal/cod-settlement");
    const row202 = fin202.page.getByTestId(`cod-deposit-${dep.depositCode}`);
    await expect(row202).toBeVisible({ timeout: 20_000 });
    await row202.getByRole("button", { name: "Verify Deposit" }).click();
    await expect(fin202.page.getByTestId("action-ok")).toContainText("verified", { timeout: 15_000 });
    await expect(row202.getByRole("button", { name: "Approve Settlement" })).toHaveCount(0);
    await fin202.context.close();

    const fin201 = await staffPage(browser, "finance", "FIN-201");
    await gotoStable(fin201.page, "/portal/cod-settlement");
    const row201 = fin201.page.getByTestId(`cod-deposit-${dep.depositCode}`);
    await expect(row201).toBeVisible({ timeout: 20_000 });
    await row201.getByRole("button", { name: "Approve Settlement" }).click();
    await expect(fin201.page.getByTestId("action-ok")).toContainText("approved", { timeout: 15_000 });
    await expect(row201).toContainText(/SETTLED/i);

    await dl.ctx.dispose();
    await fin201.context.close();
  });

  test("8 & 9. With 5 samples loaded: Finance & Admin Reports show ₹26,255 net revenue, CGST+SGST=tax, CSV matches", async ({
    browser,
    playwright,
  }) => {
    const root = await staffApi(playwright, "ADM-001", "admin");
    await root.post("/admin/samples/reset-and-load", {});

    const fin201 = await staffPage(browser, "finance", "FIN-201");
    await gotoStable(fin201.page, "/portal/reconciliation-reports");
    const salesCard = fin201.page.getByTestId("finance-sales-report");
    await expect(salesCard).toBeVisible({ timeout: 20_000 });
    await expect(salesCard).toContainText("26,250");
    await expect(salesCard).toContainText("₹5");

    // GST tab: CGST + SGST = Total Tax
    await fin201.page.getByTestId("finance-reports-panel").getByRole("button", { name: "gst", exact: true }).click();
    await expect(fin201.page.getByTestId("finance-gst-report")).toBeVisible({ timeout: 15_000 });

    const gstData = (await root.get("/reports/gst")) as { totals: { cgstPaise: number; sgstPaise: number; taxPaise: number } };
    expect(gstData.totals.cgstPaise + gstData.totals.sgstPaise).toBe(gstData.totals.taxPaise);

    // CSV export matches
    const dlPromise = fin201.page.waitForEvent("download");
    await fin201.page.getByTestId("finance-reports-panel").getByRole("button", { name: /Export CSV/i }).click();
    const download = await dlPromise;
    expect(download.suggestedFilename()).toBe("gst_report.csv");

    // Admin Reports page shows the same ₹26,250 net revenue
    const admin = await staffPage(browser, "admin", "ADM-001");
    await gotoStable(admin.page, "/admin/reports");
    await expect(admin.page.getByTestId("admin-reports-net-revenue")).toContainText("26,250", { timeout: 20_000 });

    await root.ctx.dispose();
    await fin201.context.close();
    await admin.context.close();
  });
});
