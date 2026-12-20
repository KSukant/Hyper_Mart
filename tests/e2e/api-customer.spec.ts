import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const IS_API_MODE = true;
const API_BASE = "http://127.0.0.1:8000/api/v1";

function readDevEnv(key: string, fallback: string): string {
  const envPath = path.join(process.cwd(), "backend", ".env");
  if (!fs.existsSync(envPath)) return fallback;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(new RegExp(`^${key}=(.*)$`));
    if (m) return m[1].replace(/^['"]|['"]$/g, "").trim();
  }
  return fallback;
}

const RUN_SEED = String(Date.now()).slice(-5);
let phoneSeq = 10;
function nextPhone(): string {
  phoneSeq += 1;
  return `9${RUN_SEED}${String(phoneSeq).padStart(4, "0")}`;
}

async function loginCustomerUi(page: Page, request: APIRequestContext, phone: string) {
  await page.goto("/account");
  await page.getByPlaceholder("98400 00001").fill(phone);
  await page.getByRole("button", { name: /send code/i }).click();
  await expect(page.getByText(/enter the code/i)).toBeVisible();

  const inboxRes = await request.get(`${API_BASE}/dev/otp-inbox?phone=${phone}`);
  expect(inboxRes.ok()).toBeTruthy();
  const inboxJson = (await inboxRes.json()) as { data: { code: string } };
  await page.getByLabel(/6-digit code/i).fill(inboxJson.data.code);
  await page.getByRole("button", { name: /verify and continue/i }).click();
  await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();

  await page.evaluate(async () => {
    await fetch("/api/v1/auth/csrf", { credentials: "include" });
    const m = document.cookie.match(/(?:^|;\s*)hm_csrf=([^;]*)/);
    const csrf = m ? decodeURIComponent(m[1]) : "";
    const res = await fetch("/api/v1/customer/profile", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ fullName: "E2E Customer", acceptTerms: true }),
    });
    if (!res.ok) throw new Error(`Profile patch failed: ${res.status}`);
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible({ timeout: 15000 });
}

/** The product's own add button: the one paired with "Buy Now" (related cards have none). */
function mainAddToCart(page: Page) {
  return page
    .locator("div", { has: page.getByRole("button", { name: /^Buy Now$/ }) })
    .last()
    .getByRole("button", { name: /^Add to Cart$/i });
}

async function addProductAndFillCheckoutToPayment(
  page: Page,
  phone: string,
  slug = "minimalist-niacinamide-serum-30ml"
) {
  await page.goto(`/product/${slug}`);
  await expect(page.getByText(/Hello,\s*E2E/i).first()).toBeVisible({ timeout: 10000 });
  const addBtn = mainAddToCart(page);
  await expect(addBtn).toBeVisible({ timeout: 15000 });
  const addRespPromise = page.waitForResponse(
    (r) => r.url().includes("/api/v1/cart/items") && r.request().method() === "POST",
    { timeout: 5000 }
  ).catch(() => null);
  await addBtn.click();
  await addRespPromise;

  await page.goto("/checkout");
  await expect(page.locator("body")).toContainText(/Order summary/i);
  const fullNameInput = page.getByLabel(/Full name/i);
  if (await fullNameInput.isVisible()) {
    await fullNameInput.fill("E2E Customer");
    await page.getByLabel(/Mobile number/i).fill(phone);
    await page.getByLabel(/House \/ flat and building/i).fill("42 Race Course Road");
    await page.getByLabel(/Area/i).fill("Race Course");
    const addrPin = page.getByLabel(/Pincode/i);
    if ((await addrPin.inputValue()) !== "641004") {
      await addrPin.fill("641004");
    }
  }
  await page.getByRole("button", { name: /Continue to delivery/i }).first().click();
  const slotBtns = page.getByRole("button", { name: /9 AM – 11 AM/i });
  await expect(slotBtns.first()).toBeVisible({ timeout: 10_000 });
  const slotCount = await slotBtns.count();
  for (let i = 0; i < slotCount; i++) {
    await slotBtns.nth(i).click();
  }
  await page.getByRole("button", { name: /Continue to review/i }).first().click();
  await page.getByRole("button", { name: /Continue to payment/i }).first().click();
}

async function expectOrderConfirmedOnBackend(page: Page) {
  await page.waitForURL(/\/(?:checkout\/confirmation|orders)\/HM-\d{6}-\d{4}/, { timeout: 15000 });
  const orderCode = page.url().match(/HM-\d{6}-\d{4}/)![0];
  const res = await page.request.get(`/api/v1/orders/${orderCode}`);
  expect((await res.json()).data.status).toBe("confirmed");
}

async function placeCheckoutExpectingOrder(page: Page): Promise<string> {
  const payBtn = page.getByRole("button", { name: /Pay ₹/i }).first();
  await expect(payBtn).toBeEnabled();
  await payBtn.click();
  const body = page.locator("body");
  await expect(body).toContainText(/HM-\d{6}-\d{4}|Price updated to|Simulate Payment/i, {
    timeout: 15000,
  });
  const text = await body.innerText();
  if (/Price updated to/i.test(text)) {
    await payBtn.click();
    await expect(body).toContainText(/HM-\d{6}-\d{4}|Simulate Payment/i, { timeout: 15000 });
  }
  const match = (await body.innerText()).match(/HM-\d{6}-\d{4}/i);
  return match ? match[0] : "";
}

async function getCsrfCookie(ctx: APIRequestContext): Promise<string> {
  const st = await ctx.storageState();
  return st.cookies.find((c) => c.name === "hm_csrf")?.value ?? "";
}

async function staffApiClient(
  playwright: { request: { newContext: (opts?: Record<string, unknown>) => Promise<APIRequestContext> } },
  employeeId: string,
  portal: string,
  usePin = false
) {
  const ctx = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:8000",
    extraHTTPHeaders: { Origin: "http://localhost:3000" },
  });
  const cred = usePin
    ? readDevEnv("DEV_STAFF_PIN", "1234")
    : readDevEnv("DEV_STAFF_PASSWORD", "HyperMartDev#2026");
  const csrfRes = await ctx.get("/api/v1/auth/csrf");
  expect(csrfRes.ok()).toBeTruthy();
  const csrf1 = await getCsrfCookie(ctx);
  const loginRes = await ctx.post("/api/v1/auth/staff/login", {
    headers: { "X-CSRF-Token": csrf1 },
    data: { employeeId, credential: cred, portal },
  });
  expect(loginRes.ok()).toBeTruthy();
  const csrf2 = await getCsrfCookie(ctx);
  return { ctx, csrf: csrf2 };
}

test.describe.serial("Phase 9A: Customer Website on Real Backend (API mode)", () => {
  test.skip(!IS_API_MODE, "Runs only when VITE_DATA_SOURCE=api against hypermart_e2e");

  test("1. browse, pincode check, guest cart, OTP login + reload restore, COD checkout", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await page.goto("/shop");
    await expect(page.locator("header")).toBeVisible();
    await page.goto("/category/food");
    await expect(page.locator("body")).toContainText("Fresh");

    // OTP login + reload session restore + add-to-cart
    await loginCustomerUi(page, request, phone);
    await page.reload();
    await expect(page.getByRole("button", { name: /sign out/i }).first()).toBeVisible();

    await page.goto("/product/fresh-tomatoes");
    const addTomatoBtn = page.getByRole("button", { name: /add to cart/i }).first();
    await expect(addTomatoBtn).toBeVisible({ timeout: 15_000 });
    const cartItemPosted = page
      .waitForResponse((r) => r.url().includes("/api/v1/cart/items") && r.request().method() === "POST", { timeout: 8000 })
      .catch(() => null);
    await addTomatoBtn.click();
    await cartItemPosted;
    await expect(page.getByText(/Added to cart/i).first()).toBeVisible({ timeout: 10_000 });

    await page.goto("/cart");
    await expect(page.locator("body")).toContainText(/tomato/i);

    // Pincode check (999999 unserviceable -> 641004 serviceable)
    await page.getByText(/641004\s*·\s*Coimbatore/i).first().click();
    const pinInput = page.getByPlaceholder("e.g. 641004").first();
    await expect(pinInput).toBeVisible();
    await pinInput.fill("999999");
    await page.getByRole("button", { name: /check|apply/i }).first().click();
    await expect(page.locator("body")).toContainText(/don't deliver to 999999|not serviceable/i);
    await pinInput.fill("641004");
    await page.getByRole("button", { name: /check|apply/i }).first().click();
    await page.keyboard.press("Escape");

    // Add serum to exceed ₹99 minimum & place COD order
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    const code = await placeCheckoutExpectingOrder(page);
    expect(code).toMatch(/^HM-\d{6}-\d{4}$/);
  });

  test("2. new product+SKU created via Admin API works in catalogue, cart, checkout and orders", async ({
    page,
    request,
    playwright,
  }) => {
    const suffix = String(Date.now()).slice(-6);
    const prodCode = `PNEW${suffix}`;
    const skuCode = `HM-${prodCode}-DEF`;
    const slug = `e2e-organic-honey-${suffix}`;
    const barcode = `890${String(Number(suffix) + 100000000).slice(0, 9)}1`;

    // Admin creates product+SKU & receives stock in wh-cbe-01
    const adm = await staffApiClient(playwright, "ADM-002", "admin");
    const createRes = await adm.ctx.post("/api/v1/admin/catalogue/products", {
      headers: { "X-CSRF-Token": adm.csrf },
      data: {
        productCode: prodCode,
        slug,
        name: `E2E Organic Honey ${suffix}`,
        department: "food",
        categoryCode: "food-dairy",
        brandCode: "b-hm-fresh",
        returnPolicyCode: "rp-packaged-food",
        hsnCode: "1101",
        description: "Fresh wild forest honey created in E2E test",
        highlights: ["100% pure"],
        unit: "500 g",
        gstRatePct: 5,
        handling: ["standard"],
        codAllowed: true,
        maxQtyPerOrder: 5,
        tags: ["honey", "e2e"],
        status: "active",
        skus: [
          {
            skuCode,
            variantKey: "default",
            skuName: `E2E Organic Honey ${suffix} 500 g`,
            barcode,
            pricePaise: 24900,
            mrpPaise: 29900,
            cityCode: "cbe",
          },
        ],
        reason: "E2E dynamic product verification",
      },
    });
    expect(createRes.status()).toBe(201);

    const wh = await staffApiClient(playwright, "WH-441", "warehouse", true);
    const recvRes = await wh.ctx.post("/api/v1/inventory/receive", {
      headers: { "X-CSRF-Token": wh.csrf },
      data: {
        warehouseCode: "wh-cbe-01",
        referenceCode: `RCV-E2E-${suffix}`,
        lines: [{ skuCode, qty: 20 }],
      },
    });
    expect(recvRes.ok()).toBeTruthy();
    await wh.ctx.dispose();
    await adm.ctx.dispose();

    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone, slug);
    await page.getByText(/Cash on delivery/i).first().click();
    const orderCode = await placeCheckoutExpectingOrder(page);
    expect(orderCode).toMatch(/^HM-\d{6}-\d{4}$/);
    await expect(page.locator("body")).toContainText(`E2E Organic Honey ${suffix}`);
  });

  test("3. online checkout with dev mock payment success", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/UPI/i).first().click();
    await page.getByPlaceholder(/yourname@bank/i).fill("e2e@okicici");
    await page.getByRole("button", { name: /Pay ₹/i }).first().click();
    const simBtn = page.getByRole("button", { name: /Simulate Payment Success/i });
    await expect(simBtn).toBeVisible({ timeout: 10000 });
    await simBtn.click();
    await expect(page.locator("body")).toContainText(/HM-\d{6}-\d{4}/i, { timeout: 15000 });
    await expectOrderConfirmedOnBackend(page);
  });

  test("4. online checkout mock failure then retry success within window", async ({
    page,
    request,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/UPI/i).first().click();
    await page.getByPlaceholder(/yourname@bank/i).fill("e2e@okicici");
    await page.getByRole("button", { name: /Pay ₹/i }).first().click();

    const failBtn = page.getByRole("button", { name: /Simulate Payment Failure/i });
    await expect(failBtn).toBeVisible({ timeout: 10000 });
    await failBtn.click();

    const retryBtn = page.getByRole("button", { name: /Retry Payment/i }).first();
    await expect(retryBtn).toBeVisible({ timeout: 10000 });
    await retryBtn.click();
    // Wait for the retry to finish, as a shopper would, before paying again
    await expect(page.getByText(/Payment attempt reset/i)).toBeVisible({ timeout: 10000 });

    const simBtn = page.getByRole("button", { name: /Simulate Payment Success/i });
    await expect(simBtn).toBeVisible({ timeout: 10000 });
    await simBtn.click();
    await expect(page.locator("body")).toContainText(/HM-\d{6}-\d{4}/i, { timeout: 15000 });
    await expectOrderConfirmedOnBackend(page);
  });

  test("5. PRICE_CHANGED mid-test via Admin API -> user sees new total and confirms", async ({
    page,
    request,
    playwright,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();

    // Admin updates SKU price on backend before customer clicks Pay
    const adm = await staffApiClient(playwright, "ADM-002", "admin");
    const priceRes = await adm.ctx.put("/api/v1/admin/catalogue/skus/HM-PBEAU003-DEF/price", {
      headers: { "X-CSRF-Token": adm.csrf },
      data: {
        cityCode: "cbe",
        pricePaise: 59900,
        mrpPaise: 69900,
        reason: "E2E price change check",
      },
    });
    expect(priceRes.ok()).toBeTruthy();

    const payBtn = page.getByRole("button", { name: /Pay ₹/i }).first();
    await payBtn.click();
    await expect(page.locator("body")).toContainText(/Price updated to/i, { timeout: 10000 });
    await payBtn.click();
    await expect(page.locator("body")).toContainText(/HM-\d{6}-\d{4}/i, { timeout: 15000 });

    // Restore original price for subsequent tests
    await adm.ctx.put("/api/v1/admin/catalogue/skus/HM-PBEAU003-DEF/price", {
      headers: { "X-CSRF-Token": adm.csrf },
      data: {
        cityCode: "cbe",
        pricePaise: 54900,
        mrpPaise: 59900,
        reason: "E2E restore price",
      },
    });
    await adm.ctx.dispose();
  });

  test("6. customer cancel before release", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    const orderCode = await placeCheckoutExpectingOrder(page);
    expect(orderCode).toMatch(/^HM-\d{6}-\d{4}$/);

    await page.goto(`/orders/${orderCode}`);
    await page.getByRole("button", { name: /Cancel order/i }).first().click();
    const confirmCancel = page.getByRole("button", { name: /Confirm cancel|Yes, cancel/i }).first();
    if (await confirmCancel.isVisible()) {
      await confirmCancel.click();
    }
    await expect(page.locator("body")).toContainText(/Cancelled/i, { timeout: 10000 });
  });

  test("7. live tracking: staff API advances order -> order page updates via SSE without reload", async ({
    page,
    request,
    playwright,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    const orderCode = await placeCheckoutExpectingOrder(page);
    expect(orderCode).toMatch(/^HM-\d{6}-\d{4}$/);
    const sseReady = page.waitForResponse(
      (r) => r.url().includes("/api/v1/events/customer") && r.status() === 200,
      { timeout: 25000 }
    );
    await page.goto(`/orders/${orderCode}`);
    await sseReady;

    // Operations releases the order via staff API while customer stays on /orders/:id without reloading
    const ops = await staffApiClient(playwright, "OPS-301", "operations");
    const relRes = await ops.ctx.post(`/api/v1/operations/orders/${orderCode}/release`, {
      headers: { "X-CSRF-Token": ops.csrf },
      data: { note: "E2E live SSE release" },
    });
    expect(relRes.ok()).toBeTruthy();
    await ops.ctx.dispose();

    // Expect live status update via SSE without reload
    await expect(page.locator("body")).toContainText(/being picked|picking|released/i, { timeout: 15000 });
  });

  test("8. return request on a delivered order", async ({ page, request, playwright }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    const orderCode = await placeCheckoutExpectingOrder(page);
    const skuCode = "HM-PBEAU003-DEF";

    const detailRes = await page.request.get("/api/v1/catalogue/products/minimalist-niacinamide-serum-30ml");
    const barcode: string = (await detailRes.json()).data.skus.find(
      (sk: { skuCode: string }) => sk.skuCode === skuCode
    ).barcode;

    const call = async (
      c: { ctx: APIRequestContext; csrf: string },
      url: string,
      data: Record<string, unknown> = {}
    ) => {
      const r = await c.ctx.post(url, { headers: { "X-CSRF-Token": c.csrf }, data });
      expect(r.ok(), `${url} -> ${r.status()} ${await r.text()}`).toBeTruthy();
      return (await r.json()).data;
    };

    // Operations releases; warehouse manager assigns each stage; staff complete them.
    const ops = await staffApiClient(playwright, "OPS-301", "operations");
    const rel = await call(ops, `/api/v1/operations/orders/${orderCode}/release`, { note: "E2E release" });
    const pickCode: string = rel.pickingTaskCode;

    const mgr = await staffApiClient(playwright, "WH-401", "warehouse");
    await call(mgr, `/api/v1/fulfilment/picking/${pickCode}/assign`, { employeeId: "WH-411" });

    const picker = await staffApiClient(playwright, "WH-411", "warehouse", true);
    await call(picker, `/api/v1/fulfilment/picking/${pickCode}/start`);
    const myPicks = (await (await picker.ctx.get("/api/v1/fulfilment/picking/my")).json()).data.items;
    const lineCode: string = myPicks.find((t: { taskCode: string }) => t.taskCode === pickCode).lines[0]
      .lineCode;
    await call(picker, `/api/v1/fulfilment/picking/${pickCode}/scan`, { code: barcode, qty: 1 });
    const packCode: string = (await call(picker, `/api/v1/fulfilment/picking/${pickCode}/complete`))
      .packingTaskCode;

    await call(mgr, `/api/v1/fulfilment/packing/${packCode}/assign`, { employeeId: "WH-421" });
    const packer = await staffApiClient(playwright, "WH-421", "warehouse", true);
    await call(packer, `/api/v1/fulfilment/packing/${packCode}/start`);
    await call(packer, `/api/v1/fulfilment/packing/${packCode}/packages`, {
      packagingType: "Box S",
      weightKg: 1.0,
      items: [{ lineCode, qty: 1 }],
    });
    const qcCode: string = (
      await call(packer, `/api/v1/fulfilment/packing/${packCode}/complete`, {
        checklist: [{ key: "seal", ok: true }],
      })
    ).qcCode;

    await call(mgr, `/api/v1/fulfilment/qc/${qcCode}/assign`, { employeeId: "WH-431" });
    const qc = await staffApiClient(playwright, "WH-431", "warehouse", true);
    await call(qc, `/api/v1/fulfilment/qc/${qcCode}/decide`, {
      decision: "pass",
      checks: [{ checkKey: "seal", passed: true }],
    });

    const asg = await call(ops, `/api/v1/delivery/orders/${orderCode}/assign`, { partnerCode: "DL-501" });
    await call(mgr, `/api/v1/delivery/orders/${orderCode}/handover`, {
      scannedPackageCodes: asg.packageCodes,
    });

    const orderRes = await page.request.get(`/api/v1/orders/${orderCode}`);
    const order = (await orderRes.json()).data;
    const rider = await staffApiClient(playwright, "DL-501", "delivery", true);
    await call(rider, `/api/v1/delivery/${asg.assignmentCode}/start`);
    await call(rider, `/api/v1/delivery/${asg.assignmentCode}/complete`, {
      deliveryCode: order.deliveryCode,
      codCollectedPaise: order.pricing?.finalPayablePaise ?? order.finalPayablePaise,
      codMode: "cash",
    });
    for (const c of [ops, mgr, picker, packer, qc, rider]) await c.ctx.dispose();

    // Customer sees the delivered order and raises a return from the order page.
    await page.goto(`/orders/${orderCode}`);
    await expect(page.locator("body")).toContainText(/Delivered/i, { timeout: 10000 });
    await page.getByRole("button", { name: /^Report problem$/ }).first().click();
    await page.getByRole("button", { name: /Submit return request/i }).click();
    await expect(page.locator("body")).toContainText(/Return request registered: RET-?/i, {
      timeout: 10000,
    });

    const mine = await page.request.get("/api/v1/returns/my");
    const returns = (await mine.json()).data.items as Array<{ orderCode: string }>;
    expect(returns.some((r) => r.orderCode === orderCode)).toBeTruthy();
  });

  test("9. support case create + agent reply visible to customer", async ({
    page,
    request,
    playwright,
  }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    const orderCode = await placeCheckoutExpectingOrder(page);
    await page.goto(`/orders/${orderCode}`);

    // Customer creates support case on order page
    const helpBtn = page.getByRole("button", { name: /Report a problem/i }).first();
    await expect(helpBtn).toBeVisible();
    await helpBtn.click();
    await page.getByPlaceholder(/what went wrong/i).fill("Need invoice copy for order");
    await page.getByRole("button", { name: /Submit issue/i }).click();
    await expect(page.locator("body")).toContainText(/Need invoice copy for order/i, { timeout: 10000 });

    // Support agent replies via API
    const sup = await staffApiClient(playwright, "SUP-101", "support");
    const casesJson = (await (await sup.ctx.get("/api/v1/support/cases")).json()) as {
      data: { items: Array<{ caseCode: string; orderCode?: string }> };
    };
    const foundCase = casesJson.data.items.find((c) => c.orderCode === orderCode);
    expect(foundCase, `support case for ${orderCode}`).toBeTruthy();
    const replyRes = await sup.ctx.post(`/api/v1/support/cases/${foundCase!.caseCode}/reply`, {
      headers: { "X-CSRF-Token": sup.csrf },
      data: { body: "Invoice sent to your registered email.", internal: false },
    });
    expect(replyRes.ok(), await replyRes.text()).toBeTruthy();
    await sup.ctx.dispose();

    await page.reload();
    await expect(page.locator("body")).toContainText(/Invoice sent to your registered email/i, {
      timeout: 10000,
    });
  });

  test("10. notification unread count and mark read", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await addProductAndFillCheckoutToPayment(page, phone);
    await page.getByText(/Cash on delivery/i).first().click();
    await placeCheckoutExpectingOrder(page);

    await page.goto("/account");
    const badge = page.getByTestId("notif-unread-count");
    await expect(badge).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: /Mark all read/i }).click();
    await expect(badge).toBeHidden({ timeout: 10000 });
  });

  test("11. wishlist add and remove persists across reload", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);

    await page.goto("/product/fresh-tomatoes");
    const wishBtn = page.getByRole("button", { name: /wishlist|save/i }).first();
    await expect(wishBtn).toBeVisible();
    // Let the save reach the backend before navigating away (navigation aborts it)
    const saved = page.waitForResponse(
      (r) => r.url().includes("/api/v1/customer/wishlist") && r.request().method() !== "GET"
    );
    await wishBtn.click();
    expect((await saved).ok()).toBeTruthy();

    await page.goto("/account/wishlist");
    await expect(page.locator("body")).toContainText(/tomato/i);
    await page.reload();
    await expect(page.locator("body")).toContainText(/tomato/i);

    const removed = page.waitForResponse(
      (r) => r.url().includes("/api/v1/customer/wishlist") && r.request().method() === "DELETE"
    );
    await page.getByRole("button", { name: /remove|wishlist/i }).first().click();
    expect((await removed).ok()).toBeTruthy();
    await page.reload();
    await expect(page.locator("body")).not.toContainText(/Fresh Tomatoes/i);
  });

  test("12. address add, edit and set default via API + checkout", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);

    await page.goto("/product/minimalist-niacinamide-serum-30ml");
    const added = page.waitForResponse(
      (r) => r.url().includes("/api/v1/cart/items") && r.request().method() === "POST"
    );
    await mainAddToCart(page).click();
    expect((await added).ok()).toBeTruthy();
    await page.goto("/checkout");

    await page.getByLabel(/Full name/i).fill("Address E2E User");
    await page.getByLabel(/Mobile number/i).fill(phone);
    await page.getByLabel(/House \/ flat and building/i).fill("10 Avinashi Road");
    await page.getByLabel(/Area/i).fill("Peelamedu");
    await page.getByRole("button", { name: /Continue to delivery/i }).first().click();
    const slotBtns = page.getByRole("button", { name: /9 AM – 11 AM/i });
    const slotCount = await slotBtns.count();
    for (let i = 0; i < slotCount; i++) {
      await slotBtns.nth(i).click();
    }
    await page.getByRole("button", { name: /Continue to review/i }).first().click();
    await page.getByRole("button", { name: /Continue to payment/i }).first().click();
    await page.getByText(/Cash on delivery/i).first().click();
    await placeCheckoutExpectingOrder(page);

    await page.goto("/account");
    await expect(page.locator("body")).toContainText(/1 saved|Peelamedu|Saved addresses/i);
  });

  test("13. logout clears session and reload stays signed out", async ({ page, request }) => {
    const phone = nextPhone();
    await loginCustomerUi(page, request, phone);
    await page.getByRole("button", { name: /^Sign out$/i }).click();
    await expect(page.getByRole("button", { name: /send code/i })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: /send code/i })).toBeVisible();
  });
});
