import { expect, test } from "@playwright/test";
import { nextPhone, staffApi, staffPage } from "./helpers/api";
import { loginCustomerUi } from "./helpers/customer";

const ACCESSORY_SLUG = "apple-20w-usb-c-charger";
const ACCESSORY_CODE = "p-elec-005";

async function customerPost(page: import("@playwright/test").Page, url: string, body: unknown) {
  return page.evaluate(
    async ([u, b]) => {
      await fetch("/api/v1/auth/csrf", { credentials: "include" });
      const m = document.cookie.match(/(?:^|;\s*)hm_csrf=([^;]*)/);
      const r = await fetch(`/api/v1${u as string}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": m ? decodeURIComponent(m[1]) : "" },
        body: JSON.stringify(b),
      });
      return r.status;
    },
    [url, body] as const
  );
}

test.describe("Round 2 solutions", () => {
  test("1. Admin sets a fit rule; customer sees it on the product page", async ({ page, request, playwright }) => {
    const admin = await staffApi(playwright, "ADM-001", "admin");
    const model = await admin.post("/admin/device-models", {
      type: "phone",
      brand: "E2EBrand",
      model: `Fit Phone ${Date.now() % 100000}`,
      aliases: [],
    });
    await admin.put("/admin/compatibility/accessory-type", { productId: ACCESSORY_CODE, accessoryType: "charger" });
    await admin.put("/admin/compatibility", {
      rows: [{ productId: ACCESSORY_CODE, deviceModelId: model.id, status: "compatible" }],
    });

    await loginCustomerUi(page, request, nextPhone());
    expect(
      await customerPost(page, "/me/fit-devices", { deviceModelId: model.id, isPrimary: true })
    ).toBeLessThan(300);

    await page.goto(`/account/devices`);
    await expect(page.getByRole("heading", { name: /My Devices/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/E2EBrand/).first()).toBeVisible();

    await page.goto(`/product/${ACCESSORY_SLUG}`);
    const panel = page.getByRole("region", { name: /Does it fit your device/i });
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel).toContainText(/fits/i);
    await expect(panel).not.toContainText(/100%|guarantee/i);
  });

  test("2. Customer asks for a fit check; admin sees it under Asked for", async ({ page, request, browser, playwright }) => {
    const admin = await staffApi(playwright, "ADM-001", "admin");
    const model = await admin.post("/admin/device-models", {
      type: "phone",
      brand: "E2EAsk",
      model: `Ask Phone ${Date.now() % 100000}`,
      aliases: [],
    });
    await admin.put("/admin/compatibility/accessory-type", { productId: ACCESSORY_CODE, accessoryType: "charger" });

    await loginCustomerUi(page, request, nextPhone());
    expect(await customerPost(page, `/products/${ACCESSORY_SLUG}/compat-requests`, { deviceModelId: model.id })).toBeLessThan(300);

    const adm = await staffPage(browser, "admin", "ADM-001");
    await adm.page.goto("/admin/compat-requests");
    await expect(adm.page.getByRole("heading", { name: /Asked for/i })).toBeVisible({ timeout: 10_000 });
    await expect(adm.page.getByText(/E2EAsk/).first()).toBeVisible({ timeout: 10_000 });
    await adm.context.close();
  });

  test("3. Admin return policies show versions; device models page lists and adds a model", async ({ browser }) => {
    const adm = await staffPage(browser, "admin", "ADM-001");
    await adm.page.goto("/admin/return-policies");
    await expect(adm.page.getByRole("heading", { name: /Return policies/i })).toBeVisible({ timeout: 10_000 });

    await adm.page.goto("/admin/device-models");
    await expect(adm.page.getByRole("heading", { name: /Device models/i })).toBeVisible({ timeout: 10_000 });
    const name = `UI Phone ${Date.now() % 100000}`;
    await adm.page.getByLabel("brand", { exact: true }).fill("E2EUi");
    await adm.page.getByLabel("model", { exact: true }).fill(name);
    await adm.page.getByRole("button", { name: /^Add$/ }).click();
    await adm.page.getByLabel("Search").fill(name);
    await expect(adm.page.getByText(name).first()).toBeVisible({ timeout: 10_000 });
    await adm.context.close();
  });
});
