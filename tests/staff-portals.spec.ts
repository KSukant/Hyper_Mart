import { test, expect, type Page } from "@playwright/test";
import { STAFF, ROLES, STAFF_PIN, canOpen, portalsForPath, type StaffPortal, type StaffRole } from "../src/lib/staff";

/**
 * Staff portals: login matrix (13 demo accounts), page guarding, sign-out,
 * error messages, permission checks in the store, and the full order flow.
 *
 * Run against a production build:  npm run start:fast  (then)  npx playwright test
 * or set PLAYWRIGHT_BASE_URL to another port.
 */

const portalOf = (role: StaffRole) => ROLES[role].portal;

/** A page each account must NOT be able to open, and what should happen. */
const FORBIDDEN: Record<string, { path: string; expect: "no-access" | StaffPortal }> = {
  "ADM-001": { path: "/warehouse/dashboard", expect: "warehouse" },
  "ADM-002": { path: "/admin/users", expect: "no-access" },
  "SUP-101": { path: "/portal/payment-ledger", expect: "finance" },
  "SUP-102": { path: "/portal/escalations", expect: "no-access" },
  "FIN-201": { path: "/portal/support", expect: "support" },
  "FIN-202": { path: "/portal/reconciliation-reports", expect: "no-access" },
  "OPS-301": { path: "/admin", expect: "admin" },
  "WH-401": { path: "/delivery-partner/dashboard", expect: "delivery" },
  "WH-411": { path: "/warehouse/dashboard", expect: "no-access" },
  "WH-421": { path: "/warehouse/quality", expect: "no-access" },
  "WH-431": { path: "/warehouse/inventory", expect: "no-access" },
  "WH-441": { path: "/warehouse/assignments", expect: "no-access" },
  "DL-501": { path: "/portal", expect: "operations" },
};

async function login(page: Page, portal: StaffPortal, employeeId: string, pin = STAFF_PIN) {
  await page.goto(`/login/${portal}`);
  await page.locator('input[name="employeeId"]').fill(employeeId);
  await page.locator('input[name="pin"]').fill(pin);
  await page.locator('input[name="pin"]').press("Enter");
}

const pathOf = (page: Page) => new URL(page.url()).pathname;

test.describe("login matrix", () => {
  for (const s of STAFF) {
    const portal = portalOf(s.role);
    const role = ROLES[s.role];

    test(`${s.employeeId} ${role.label}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));

      // Lower case + spaces are accepted.
      await login(page, portal, `  ${s.employeeId.toLowerCase()} `);
      await expect.poll(() => pathOf(page)).toBe(role.home);

      // Top bar shows name, role and employee ID.
      const chip = page.getByTestId("staff-chip").first();
      await expect(chip).toBeVisible();
      await expect(chip).toContainText(s.name);
      await expect(chip).toContainText(role.label);
      await expect(chip).toContainText(s.employeeId);

      // Sidebar shows only links this role may open (links inside staff portals).
      const hrefs = await page.locator("aside a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") || ""));
      const portalLinks = hrefs.filter((h) => h.startsWith("/") && portalsForPath(h).length > 0);
      expect(portalLinks.length).toBeGreaterThan(0);
      const bad = portalLinks.filter((h) => !canOpen(s.role, h));
      expect(bad, `links ${s.role} may not open`).toEqual([]);

      // Typing a forbidden URL.
      const f = FORBIDDEN[s.employeeId];
      await page.goto(f.path);
      if (f.expect === "no-access") {
        await expect(page.getByTestId("no-access")).toBeVisible();
        await expect(page.getByRole("link", { name: "Go to my home page" })).toHaveAttribute("href", role.home);
      } else {
        await expect.poll(() => pathOf(page)).toBe(`/login/${f.expect}`);
        expect(new URL(page.url()).searchParams.get("next")).toBe(f.path);
      }

      // Sign out ends the session; the next page asks for login again.
      await page.goto(role.home);
      await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();
      await expect.poll(() => pathOf(page)).toBe(`/login/${portal}`);
      await page.goto(role.home);
      await expect.poll(() => pathOf(page)).toBe(`/login/${portal}`);

      expect(errors).toEqual([]);
    });
  }
});

test.describe("login page", () => {
  test("error messages", async ({ page }) => {
    await login(page, "warehouse", "WH-999");
    await expect(page.getByTestId("login-error")).toHaveText("No account with that employee ID.");

    await login(page, "warehouse", "WH-411", "0000");
    await expect(page.getByTestId("login-error")).toHaveText("Wrong PIN.");

    await login(page, "warehouse", "ADM-001");
    await expect(page.getByTestId("login-error")).toContainText("This account belongs to the Admin portal.");
    await expect(page.getByTestId("login-error").getByRole("link")).toHaveAttribute("href", "/login/admin");
  });

  test("warehouse demo list shows all 5 roles and one click fills the form", async ({ page }) => {
    await page.goto("/login/warehouse");
    const list = page.getByTestId("demo-accounts");
    for (const label of ["Warehouse Manager", "Picker", "Packer", "Quality Checker", "Inventory Officer"]) {
      await expect(list).toContainText(label);
    }
    await list.getByRole("button", { name: /Suresh Babu/ }).click();
    await expect(page.locator('input[name="employeeId"]')).toHaveValue("WH-421");
    await expect(page.locator('input[name="pin"]')).toHaveValue(STAFF_PIN);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");
    await expect(page.getByTestId("desk-packer")).toBeVisible();
  });

  test("?next= is used only when the role may open it", async ({ page }) => {
    await page.goto("/login/warehouse?next=/warehouse/quality/reports");
    await page.locator('input[name="employeeId"]').fill("WH-431");
    await page.locator('input[name="pin"]').fill(STAFF_PIN);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => pathOf(page)).toBe("/warehouse/quality/reports");

    await page.goto("/login/warehouse?next=/warehouse/dashboard");
    // Already signed in as QC: goes to QC home, not the manager dashboard.
    await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");
  });

  test("unknown portal shows the chooser", async ({ page }) => {
    await page.goto("/login/nope");
    await expect(page.getByRole("heading", { name: "Choose your portal" })).toBeVisible();
  });

  test("sessions are per portal", async ({ page }) => {
    await login(page, "warehouse", "WH-401");
    await expect.poll(() => pathOf(page)).toBe("/warehouse/dashboard");
    await page.goto("/admin");
    await expect.poll(() => pathOf(page)).toBe("/login/admin");
    // The warehouse session is untouched.
    await page.goto("/warehouse/dashboard");
    await expect(page.getByTestId("staff-chip").first()).toContainText("Arjun Mehta");
  });
});

/* ── Store-level permission checks (calling the action directly) ── */

async function callHub(page: Page, action: string, ...args: unknown[]) {
  return page.evaluate(
    async ([a, rest]) => {
      // The hub store is reachable through the page's module graph via a test hook.
      const w = window as unknown as { __hub?: { getState: () => Record<string, (...x: unknown[]) => unknown> } };
      if (!w.__hub) throw new Error("hub test hook missing");
      return w.__hub.getState()[a as string](...(rest as unknown[]));
    },
    [action, args] as const,
  );
}

test.describe("permissions in the store", () => {
  test("picker can't pack, packer can't pass QC, inventory officer can't assign", async ({ page }) => {
    await login(page, "warehouse", "WH-411");
    await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");
    expect(await callHub(page, "finishPacking", "X", "Box M")).toEqual({ ok: false, error: "A Picker can't pack orders." });

    await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();
    await login(page, "warehouse", "WH-421");
    await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");
    expect(await callHub(page, "qcDecision", "X", "pass", "")).toEqual({ ok: false, error: "A Packer can't pass, fail or hold orders." });

    await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();
    await login(page, "warehouse", "WH-441");
    await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");
    expect(await callHub(page, "assignStaff", "X", { picker: "WH-411", packer: "WH-421", qc: "WH-431" })).toEqual({
      ok: false,
      error: "An Inventory Officer can't assign warehouse staff.",
    });
    expect(await callHub(page, "releaseOrder", "X")).toEqual({ ok: false, error: "Sign in to the Operations portal first." });
  });
});

/* ── Admin switches an account off ── */

test("switched-off account is signed out and can't sign in", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "warehouse", "WH-411");
  await expect.poll(() => pathOf(page)).toBe("/warehouse/worker");

  const admin = await ctx.newPage();
  await login(admin, "admin", "ADM-001");
  await expect.poll(() => pathOf(admin)).toBe("/admin");
  await admin.goto("/admin/users");
  await admin.getByTestId("staff-row-WH-411").getByRole("button", { name: /switch off/ }).click();
  await expect(admin.getByTestId("action-ok")).toContainText("Kiran Patel switched off");

  // Next page the picker opens: signed out, with the message.
  await page.goto("/warehouse/worker");
  await expect.poll(() => pathOf(page)).toBe("/login/warehouse");
  await expect(page.getByTestId("login-error")).toHaveText("This account is switched off. Ask an admin.");
  await page.locator('input[name="employeeId"]').fill("WH-411");
  await page.locator('input[name="pin"]').fill(STAFF_PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("login-error")).toHaveText("This account is switched off. Ask an admin.");

  // Reset demo data turns it back on.
  admin.once("dialog", (d) => d.accept());
  await admin.getByRole("button", { name: /Reset demo data/ }).click();
  await expect(admin.getByTestId("action-ok")).toContainText("Demo data reset");
  await ctx.close();
});

/* ── Full order flow ── */

test("full order flow: shop → ops → warehouse → delivery → customer", async ({ page }) => {
  test.setTimeout(120_000);

  // 1. Shop order through the real checkout.
  await page.goto("/product/aashirvaad-atta-5kg");
  await page.getByRole("button", { name: /add to cart/i }).first().click();
  await page.goto("/checkout");
  await page.getByRole("button", { name: /continue to delivery/i }).first().click();
  await page.getByRole("button", { name: /continue to review/i }).first().click();
  await page.getByRole("button", { name: /continue to payment/i }).first().click();
  await page.getByPlaceholder(/yourname@bank/).fill("demo@upi");
  await page.getByRole("button", { name: /^Pay ₹/ }).first().click();
  await expect.poll(() => pathOf(page), { timeout: 20_000 }).toMatch(/^\/orders\//);
  const orderId = decodeURIComponent(pathOf(page).split("/").pop()!);

  // 2. Operations releases it.
  await login(page, "operations", "OPS-301");
  await expect.poll(() => pathOf(page)).toBe("/portal");
  const ops = page.getByTestId("ops-release");
  await ops.locator("li", { hasText: orderId }).getByRole("button", { name: "Release" }).click();
  await expect(ops.getByTestId("action-ok")).toContainText("released");

  // 3. Warehouse manager assigns picker, packer, QC.
  await login(page, "warehouse", "WH-401");
  await expect.poll(() => pathOf(page)).toBe("/warehouse/dashboard");
  const row = page.getByTestId("assign-row").filter({ hasText: orderId });
  await row.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByTestId("manager-pipeline").getByTestId("action-ok")).toContainText("Staff assigned");
  await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();

  // 4. Picker picks every line and finishes.
  await login(page, "warehouse", "WH-411");
  const pick = page.getByTestId("pick-card").filter({ hasText: orderId });
  await expect(pick).toBeVisible();
  const lines = pick.locator("button[aria-pressed]");
  for (let i = 0; i < (await lines.count()); i++) {
    await lines.nth(i).click();
    await expect(lines.nth(i)).toHaveAttribute("aria-pressed", "true");
  }
  await pick.getByRole("button", { name: /Finish picking/ }).click();
  await expect(page.getByTestId("action-ok")).toContainText("Picking finished");
  await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();

  // 5. Packer checks items, chooses packaging, finishes.
  await login(page, "warehouse", "WH-421");
  const pack = page.getByTestId("pack-card").filter({ hasText: orderId });
  await expect(pack).toBeVisible();
  const items = pack.locator("ul button[aria-pressed]");
  for (let i = 0; i < (await items.count()); i++) {
    await items.nth(i).click();
    await expect(items.nth(i)).toHaveAttribute("aria-pressed", "true");
  }
  await pack.getByRole("button", { name: "Box M" }).click();
  await pack.getByRole("button", { name: /Finish packing/ }).click();
  await expect(page.getByTestId("action-ok")).toContainText("Packed");
  await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();

  // 6. QC passes it.
  await login(page, "warehouse", "WH-431");
  await page.getByTestId("qc-card").filter({ hasText: orderId }).getByRole("button", { name: "Pass" }).click();
  await expect(page.getByTestId("action-ok")).toContainText("QC passed");
  await page.getByTestId("staff-chip").first().getByRole("button", { name: "Sign out" }).click();

  // 7. Manager hands it over.
  await login(page, "warehouse", "WH-401");
  await page.getByTestId("manager-pipeline").locator("li", { hasText: orderId }).getByRole("button", { name: /Hand over/ }).click();
  await expect(page.getByTestId("manager-pipeline").getByTestId("action-ok")).toContainText("handed to delivery");

  // 8. Delivery partner delivers it.
  await login(page, "delivery", "DL-501");
  await expect.poll(() => pathOf(page)).toBe("/delivery-partner/dashboard");
  await page.getByTestId("delivery-hub").locator("li", { hasText: orderId }).getByRole("button", { name: "Mark delivered" }).click();
  await expect(page.getByTestId("delivery-hub").getByTestId("action-ok")).toContainText("delivered");

  // 9. The customer sees "Delivered".
  await page.goto(`/orders/${encodeURIComponent(orderId)}`);
  await expect(page.getByText("Delivered").first()).toBeVisible();

  // Audit log shows every step, by the right person.
  await login(page, "admin", "ADM-001");
  await page.goto("/admin/audit");
  const log = page.getByTestId("audit-log");
  for (const [emp, action] of [
    ["OPS-301", "Released order to warehouse"],
    ["WH-401", "Assigned staff"],
    ["WH-411", "Finished picking"],
    ["WH-421", "Finished packing"],
    ["WH-431", "QC passed"],
    ["WH-401", "Handed parcel to delivery"],
    ["DL-501", "Delivered order"],
  ]) {
    await expect(log.getByTestId("audit-row").filter({ hasText: orderId }).filter({ hasText: emp }).filter({ hasText: action })).toHaveCount(1);
  }
});
