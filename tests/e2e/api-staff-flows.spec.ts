import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { IS_API_MODE, seedCustomerOrder, staffApi, staffPage, type SeededOrder } from "./helpers/api";
import { assignPartner, assignPick, crew, deliveryCodeOf, handover, pack, pick, qcDecide, release, toOutForDelivery } from "./helpers/flow";

test.skip(!IS_API_MODE, "Runs against the hypermart_e2e database");

type Pw = { request: { newContext: (opts?: Record<string, unknown>) => Promise<APIRequestContext> } };
const ok = (page: Page) => page.getByTestId("action-ok").first();
const bad = (page: Page) => page.getByTestId("action-error").first();

test.describe("picker rules on the backend", () => {
  test("wrong barcode, weight outside ±10%, shortage with cancel_item shows the credit", async ({ browser, playwright }) => {
    test.setTimeout(180_000);
    const c = await crew(playwright);
    const weighed = await seedCustomerOrder(playwright, { slug: "fresh-tomatoes", payment: "cod" });
    await release(c, weighed.orderCode);
    await assignPick(c, weighed.orderCode);

    const { page, context } = await staffPage(browser, "warehouse", "WH-411");
    await page.goto("/warehouse/worker");
    const card = page.getByTestId("pick-card").filter({ hasText: weighed.orderCode });
    await card.getByRole("button", { name: "Start Picking" }).click();

    // A barcode from another product is refused.
    await card.getByLabel(/Scan barcode for/).first().fill("0000000000000");
    await card.getByRole("button", { name: /Scan Barcode/ }).first().click();
    await expect(bad(page)).toBeVisible({ timeout: 10_000 });

    // The right one is accepted, then a weight 30% off is refused and one 5% off is saved.
    const barcode = (await card.innerText()).match(/Barcode\s+(\d{8,14})/)![1];
    await card.getByLabel(/Scan barcode for/).first().fill(barcode);
    await card.getByRole("button", { name: /Scan Barcode|Re-verify/ }).first().click();
    await expect(ok(page)).toContainText("Scanned", { timeout: 10_000 });
    const grams = card.getByLabel(/Actual grams for/).first();
    const est = Number(await grams.inputValue());
    expect(est).toBeGreaterThan(0);
    await grams.fill(String(Math.round(est * 0.7)));
    await card.getByRole("button", { name: /Save Weight/ }).click();
    await expect(bad(page)).toBeVisible({ timeout: 10_000 });
    await grams.fill(String(Math.round(est * 0.95)));
    await card.getByRole("button", { name: /Save Weight/ }).click();
    await expect(page.getByTestId("action-error")).toHaveCount(0, { timeout: 10_000 });
    await expect(card.getByText(/Actual:/)).toBeVisible({ timeout: 10_000 });
    await context.close();

    // Shortage on a 2-unit line, customer chose "cancel the item": the credit is shown at packing.
    const short = await seedCustomerOrder(playwright, { qty: 2, payment: "cod" });
    await release(c, short.orderCode);
    await assignPick(c, short.orderCode);
    const p2 = await staffPage(browser, "warehouse", "WH-411");
    await p2.page.goto("/warehouse/worker");
    const sc = p2.page.getByTestId("pick-card").filter({ hasText: short.orderCode });
    await sc.getByRole("button", { name: "Start Picking" }).click();
    // Found 1 of 2: the missing unit is short (the customer chose to cancel it), the rest is scanned.
    await sc.getByRole("button", { name: /Scan Barcode|Re-verify/ }).first().click();
    await expect(ok(p2.page)).toContainText("Scanned", { timeout: 10_000 });
    await sc.getByRole("button", { name: "Report shortage" }).click();
    await sc.getByLabel("Found qty").fill("1");
    await sc.getByRole("button", { name: "Submit Shortage Exception" }).click();
    await expect(sc.getByText(/Short: 1/)).toBeVisible({ timeout: 10_000 });
    await sc.getByRole("button", { name: "Complete Picking" }).click();
    await expect(p2.page).toHaveURL(/\/warehouse\/worker\/picker\/completed/, { timeout: 10_000 });
    await p2.context.close();
    const packed = await pack(c, short.orderCode);
    expect(packed.creditPaise).toBeGreaterThan(0);
  });
});

test.describe("QC", () => {
  test("QC fail sends the order back to packing", async ({ browser, playwright }) => {
    test.setTimeout(150_000);
    const c = await crew(playwright);
    const order = await seedCustomerOrder(playwright);
    await release(c, order.orderCode);
    await assignPick(c, order.orderCode);
    await pick(c, order.orderCode);
    await pack(c, order.orderCode);
    const list = (await c.mgr.get("/fulfilment/qc")).items as Array<{ orderCode: string; qcCode: string }>;
    await c.mgr.post(`/fulfilment/qc/${list.find((q) => q.orderCode === order.orderCode)!.qcCode}/assign`, { employeeId: "WH-431" });

    const qc = await staffPage(browser, "warehouse", "WH-431");
    await qc.page.goto("/warehouse/worker/quality-checker/queue");
    const queueCard = qc.page.getByTestId("qc-card").filter({ hasText: order.orderCode });
    await expect(queueCard).toBeVisible({ timeout: 20_000 });
    await queueCard.getByRole("button", { name: /Start check/i }).click();
    const card = qc.page.getByTestId("qc-card").filter({ hasText: order.orderCode });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.getByLabel(/Reason/).fill("Seal broken at inspection");
    await card.getByRole("button", { name: "Fail", exact: true }).click();
    await expect(qc.page).toHaveURL(/\/warehouse\/worker\/quality-checker\/failed/, { timeout: 10_000 });
    const detail = await c.ops.get(`/operations/orders/${order.orderCode}`);
    expect(detail.status).toBe("packing");
    await qc.context.close();
  });
});

async function codeLockScenario(c: Awaited<ReturnType<typeof crew>>, order: SeededOrder) {
  return toOutForDelivery(c, order);
}

test.describe("delivery", () => {
  test("5 wrong codes lock the delivery, Operations unlocks it, then it completes", async ({ browser, playwright }) => {
    test.setTimeout(180_000);
    const c = await crew(playwright);
    const order = await seedCustomerOrder(playwright);
    await codeLockScenario(c, order);
    const right = await deliveryCodeOf(order);
    const wrong = right === "1111" ? "2222" : "1111";

    const partner = await staffPage(browser, "delivery", "DL-501");
    await partner.page.goto("/delivery-partner/tasks");
    const task = partner.page.getByTestId("delivery-hub").locator("li").filter({ hasText: order.orderCode }).first();
    for (let i = 0; i < 5; i += 1) {
      await task.getByPlaceholder(/4-digit code/i).fill(wrong);
      await task.getByRole("button", { name: /Verify Code/ }).click();
      await expect(bad(partner.page)).toContainText(i < 4 ? `${4 - i} attempt` : /locked/i, { timeout: 10_000 });
    }

    const ops = await staffPage(browser, "operations", "OPS-301");
    await ops.page.goto("/portal/orders");
    const locked = ops.page.getByTestId("locked-codes").locator("li").filter({ hasText: order.orderCode });
    await expect(locked).toBeVisible({ timeout: 20_000 });
    await locked.getByLabel(/Unlock reason/).fill("Customer verified by phone");
    await locked.getByRole("button", { name: "Unlock Code" }).click();
    await expect(ok(ops.page)).toContainText("unlocked");

    // Unlocking issues a fresh code; the customer's order page shows the new one.
    const fresh = await deliveryCodeOf(order);
    expect(fresh).toMatch(/^\d{4}$/);
    await task.getByPlaceholder(/4-digit code/i).fill(fresh);
    await expect(task.getByRole("button", { name: /Verify Code/ })).toBeEnabled({ timeout: 15_000 });
    await task.getByRole("button", { name: /Verify Code/ }).click();
    await expect(ok(partner.page)).toContainText("delivered");
    await partner.context.close();
    await ops.context.close();
  });

  test("failed delivery then reattempt delivers; refused then return to warehouse restocks", async ({ browser, playwright }) => {
    test.setTimeout(240_000);
    const c = await crew(playwright);
    const a = await seedCustomerOrder(playwright);
    await toOutForDelivery(c, a);
    const partner = await staffPage(browser, "delivery", "DL-501");
    const ops = await staffPage(browser, "operations", "OPS-301");
    await partner.page.goto("/delivery-partner/tasks");
    let task = partner.page.getByTestId("delivery-hub").locator("li").filter({ hasText: a.orderCode }).first();
    await task.getByRole("button", { name: "Delivery Failed" }).click();
    await task.getByRole("button", { name: "Confirm Fail" }).click();
    await expect(ok(partner.page)).toBeVisible({ timeout: 10_000 });

    await ops.page.goto("/portal/orders");
    await ops.page.getByTestId("ops-release").locator("li").filter({ hasText: a.orderCode }).getByRole("button", { name: "Schedule Reattempt" }).click();
    await expect(ok(ops.page)).toBeVisible({ timeout: 10_000 });

    await partner.page.reload();
    task = partner.page.getByTestId("delivery-hub").locator("li").filter({ hasText: a.orderCode }).first();
    await task.getByRole("button", { name: /Start Delivery/ }).click();
    await expect(task.getByPlaceholder(/4-digit code/i)).toBeVisible({ timeout: 15_000 });
    await task.getByPlaceholder(/4-digit code/i).fill(await deliveryCodeOf(a));
    await task.getByRole("button", { name: /Verify Code/ }).click();
    await expect(ok(partner.page)).toContainText("delivered");

    // Refused at the door: back to the warehouse, received and restocked.
    const b = await seedCustomerOrder(playwright);
    const before = await stockAvailable(c, b);
    const out = await toOutForDelivery(c, b);
    await partner.page.reload();
    task = partner.page.getByTestId("delivery-hub").locator("li").filter({ hasText: b.orderCode }).first();
    await task.getByRole("button", { name: "Delivery Failed" }).click();
    await task.locator("select").last().selectOption("Customer refused");
    await task.getByRole("button", { name: "Confirm Fail" }).click();
    await expect(ok(partner.page)).toBeVisible({ timeout: 10_000 });
    await ops.page.reload();
    await ops.page.getByTestId("ops-release").locator("li").filter({ hasText: b.orderCode }).getByRole("button", { name: "Return to Warehouse" }).click();
    await expect(ok(ops.page)).toBeVisible({ timeout: 10_000 });

    const mgr = await staffPage(browser, "warehouse", "WH-401");
    await mgr.page.goto("/warehouse/assignments");
    const rcv = mgr.page.getByTestId("rto-receive").locator("li").filter({ hasText: b.orderCode });
    await expect(rcv).toBeVisible({ timeout: 20_000 });
    await rcv.getByRole("button", { name: "Receive Returned Parcel" }).click();
    await expect(ok(mgr.page)).toContainText("restocked");
    await expect.poll(async () => stockAvailable(c, b), { timeout: 15_000 }).toBeGreaterThanOrEqual(before);
    void out;
    for (const x of [partner, ops, mgr]) await x.context.close();
  });
});

async function stockAvailable(c: Awaited<ReturnType<typeof crew>>, order: SeededOrder): Promise<number> {
  const detail = await c.ops.get(`/operations/orders/${order.orderCode}`);
  const sku = detail.items[0].skuCode as string;
  let cursor: string | null = null;
  for (let i = 0; i < 10; i += 1) {
    const page: { items: Array<{ skuCode: string; available: number }>; nextCursor?: string | null } = await c.mgr.get(
      `/inventory${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    const hit = page.items.find((r) => r.skuCode === sku);
    if (hit) return hit.available;
    cursor = page.nextCursor ?? null;
    if (!cursor) break;
  }
  throw new Error(`sku ${sku} not in inventory`);
}

test.describe("stock", () => {
  test("receiving increases stock; adjustment approve; the requester cannot approve their own", async ({ browser, playwright }) => {
    test.setTimeout(150_000);
    const c = await crew(playwright);
    const officer = await staffApi(playwright, "WH-441", "warehouse");
    const probe = await seedCustomerOrder(playwright);
    const before = await stockAvailable(c, probe);

    const off = await staffPage(browser, "warehouse", "WH-441");
    await off.page.goto("/warehouse/worker/inventory-officer/receiving");
    const select = off.page.getByLabel("Choose SKU");
    await expect(select).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(
        async () => (await select.locator("option").allTextContents()).findIndex((t) => /serum/i.test(t)),
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);
    const options = await select.locator("option").allTextContents();
    const idx = options.findIndex((t) => /serum/i.test(t));
    await select.selectOption({ index: idx });
    await off.page.locator('input[type="number"][min="1"]').fill("7");
    const expiryDate = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
    await off.page.getByLabel("Batch number").fill("BATCH-E2E-01");
    await off.page.getByLabel("Expiry date").fill(expiryDate);
    await off.page.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(ok(off.page)).toContainText("received");
    await expect.poll(async () => stockAvailable(c, probe), { timeout: 15_000 }).toBe(before + 7);

    await off.page.goto("/warehouse/worker/inventory-officer/adjustments");
    await off.page.getByLabel("Choose SKU").selectOption({ index: idx });
    await off.page.getByPlaceholder(/Delta/).fill("-2");
    await off.page.getByPlaceholder(/Reason/).fill("Cycle count shows two damaged");
    await off.page.getByRole("button", { name: "Request Adj" }).click();
    await expect(ok(off.page)).toContainText("requested");

    // The requester is refused if they try to decide their own request.
    const adjList = await officer.get("/inventory/adjustments");
    const mine = (adjList.items ?? adjList.adjustments)[0];
    const self = await officer.postRaw(`/inventory/adjustments/${mine.adjustmentCode}/decide`, { approve: true });
    expect(self.status()).toBe(403);

    const mgr = await staffPage(browser, "warehouse", "WH-401");
    await mgr.page.goto("/warehouse/inventory/adjustments");
    const pend = mgr.page.getByTestId("adjustment-approvals").locator("li").filter({ hasText: mine.adjustmentCode });
    await expect(pend).toBeVisible({ timeout: 20_000 });
    await pend.getByRole("button", { name: "Approve" }).click();
    await expect(ok(mgr.page)).toContainText("approved");
    await expect.poll(async () => stockAvailable(c, probe), { timeout: 15_000 }).toBe(before + 7 - 2);
    await off.context.close();
    await mgr.context.close();
  });
});

test.describe("COD", () => {
  test("partner sees cash in hand and submits the end-of-day deposit", async ({ browser, playwright }) => {
    test.setTimeout(180_000);
    const c = await crew(playwright);
    const order = await seedCustomerOrder(playwright);
    const asg = await toOutForDelivery(c, order);
    await c.partner.post(`/delivery/${asg.assignmentCode}/complete`, {
      deliveryCode: await deliveryCodeOf(order),
      codCollectedPaise: order.finalPayablePaise,
      codMode: "cash",
    });
    const partner = await staffPage(browser, "delivery", "DL-501");
    await partner.page.goto("/delivery-partner/cod-collection");
    const page = partner.page;
    const body = page.getByTestId("delivery-cod-page");
    await expect(body).toContainText(order.orderCode, { timeout: 20_000 });
    await page.getByPlaceholder(/Deposit reference/).fill(`BAG-${Date.now() % 100000}`);
    await page.getByRole("button", { name: /Submit COD Deposit/ }).click();
    await expect(ok(page)).toContainText("submitted");
    const cash = await c.partner.get("/cod/my-cash");
    expect(cash.cashInHandPaise).toBe(0);
    await partner.context.close();
    void [assignPartner, handover, qcDecide];
  });
});
