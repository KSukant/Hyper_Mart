// Run: npm run export:seed (npx tsx scripts/export-seed.ts)
// Exports backend-ready portable master data & sample scenarios JSON (ZERO PINs, passwords or secrets).
import fs from "node:fs";
import path from "node:path";
import {
  brands,
  categories,
  departments,
  products,
  returnPolicies,
  SKU_CATALOG,
} from "../src/data/catalog";
import { ACTIVE_WAREHOUSE_ID, buildInitialStockLedger } from "../src/data/inventory";
import { cities, deliverySlots, pincodes, WAREHOUSE_FACILITIES } from "../src/data/locations";
import { offers } from "../src/data/offers";
import { DEFAULT_OPERATIONAL_SETTINGS } from "../src/data/settings";
import { deliveryRules, codRules, orderChangeRules } from "../src/mocks/rules";
import { ROLES, STAFF } from "../src/data/staff";
import { demoCustomers } from "../src/data/customers";
import { buildSampleScenarios } from "../src/data/seed/sampleOrders";

const seedDir = path.join(process.cwd(), "seed");
fs.mkdirSync(seedDir, { recursive: true });

// Explicitly project staff WITHOUT PINs or secret tokens
const sanitizedStaffAccounts = STAFF.map((s) => ({
  employeeId: s.employeeId,
  name: s.name,
  role: s.role,
  portal: ROLES[s.role].portal,
  active: s.active,
  warehouseId: s.warehouseId ?? null,
}));

// Explicitly project customers WITHOUT auth credentials/secrets
const sanitizedCustomerAccounts = demoCustomers.map((c) => ({
  id: c.id,
  name: c.name,
  phone: c.phone,
  email: c.email,
  language: c.language,
  isMember: c.isMember,
  memberSince: c.memberSince ?? null,
  defaultAddressId: c.defaultAddressId,
  addresses: c.addresses,
  codRefusals: c.codRefusals,
}));

const masterData = {
  schemaVersion: 1,
  exportedAt: new Date().toISOString(),
  activeWarehouseId: ACTIVE_WAREHOUSE_ID,
  catalogue: {
    departments,
    categories,
    brands,
    returnPolicies,
    products,
    skus: SKU_CATALOG,
    offers,
  },
  startingInventory: buildInitialStockLedger(),
  locations: {
    cities,
    warehouses: WAREHOUSE_FACILITIES,
    pincodes,
    deliverySlots,
  },
  settings: {
    operational: DEFAULT_OPERATIONAL_SETTINGS,
    deliveryRules,
    codRules,
    orderChangeRules,
  },
  accounts: {
    staff: sanitizedStaffAccounts,
    customers: sanitizedCustomerAccounts,
  },
};

const scenarios = buildSampleScenarios(new Date());
const sampleOrdersSeed = {
  schemaVersion: 1,
  exportedAt: new Date().toISOString(),
  notes: "Scenario inputs replayed through the real API / performAction pipeline on PostgreSQL seeding. Each created record is tagged source = 'sample'.",
  scenarios,
  expectedResults: {
    totalSampleOrders: 5,
    expectedOrderStatus: "delivered",
    expectedPaymentStatus: "successful",
    expectedDeliveryPartnerId: "DL-501",
    expectedWarehouseId: ACTIVE_WAREHOUSE_ID,
    checks: {
      S1: { domain: "food", paymentMethod: "upi", hasWeightAdjustmentRefund: true, refundStatus: "successful" },
      S2: { domain: "fashion", paymentMethod: "card", variantItems: 2 },
      S3: { domain: "beauty", paymentMethod: "cod", codDepositStatus: "settled", verifiedBy: "FIN-202", approvedBy: "FIN-201" },
      S4: { domain: "electronics", paymentMethod: "netbanking", packageCount: 2, serialsVerifiedAtQc: true },
      S5: { domainsCountAtLeast: 3, paymentMethod: "upi", itemsCount: 4, singleAttemptDelivery: true },
    },
    stockInvariant: "For every SKU, starting onHand - soldQty === closing onHand; reserved = picked = packed = 0",
    reconciliationMismatches: 0,
  },
};

fs.writeFileSync(path.join(seedDir, "master-data.json"), `${JSON.stringify(masterData, null, 2)}\n`, "utf-8");
fs.writeFileSync(path.join(seedDir, "sample-orders.json"), `${JSON.stringify(sampleOrdersSeed, null, 2)}\n`, "utf-8");

console.log(
  `Exported seed/master-data.json (${products.length} products, ${SKU_CATALOG.length} SKUs, ${masterData.startingInventory.length} Coimbatore stock rows, ${sanitizedStaffAccounts.length} staff accounts) and seed/sample-orders.json (${scenarios.length} scenarios).`
);
