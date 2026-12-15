// Run: npx tsx scripts/validate-mocks.ts  — validates catalogue, EAN-13 barcodes, Coimbatore stock rows, and images.
import fs from "node:fs";
import path from "node:path";
import {
  products,
  brands,
  categories,
  returnPolicies,
  SKU_CATALOG,
  CATALOG_PRODUCT_COUNT,
  CATALOG_SKU_COUNT,
  isValidEan13,
} from "../src/data/catalog";
import { ACTIVE_WAREHOUSE_ID, buildInitialStockLedger } from "../src/data/inventory";
import { offers } from "../src/data/offers";
import { pincodes, warehouses, cities } from "../src/data/locations";
import { reviews } from "../src/data/customers";
import { codRules } from "../src/mocks/rules";
import { stock } from "../src/mocks/stock";
import { DEAL_SPOTLIGHT_SLOTS } from "../src/components/home/deals/dealsData";

const errs: string[] = [];
const ids = new Set<string>();
const slugs = new Set<string>();
const skuCodes = new Set<string>();
const barcodes = new Set<string>();

for (const p of products) {
  if (ids.has(p.id)) errs.push(`duplicate id ${p.id}`);
  ids.add(p.id);
  if (slugs.has(p.slug)) errs.push(`duplicate slug ${p.slug}`);
  slugs.add(p.slug);
  if (!brands.find((b) => b.id === p.brandId)) errs.push(`${p.id}: unknown brand ${p.brandId}`);
  const cat = categories.find((c) => c.id === p.categoryId);
  if (!cat) errs.push(`${p.id}: unknown category`);
  else if (cat.department !== p.department) errs.push(`${p.id}: category department mismatch`);
  if (!returnPolicies.find((r) => r.id === p.returnPolicyId)) errs.push(`${p.id}: unknown return policy`);
  if (p.attrs.department !== p.department) errs.push(`${p.id}: attrs department mismatch`);
  if (p.price > p.mrp) errs.push(`${p.id}: price above MRP`);
  if (p.memberPrice !== undefined && p.memberPrice >= p.price) errs.push(`${p.id}: memberPrice not below price`);
  if (!Number.isInteger(p.price) || !Number.isInteger(p.mrp)) errs.push(`${p.id}: non-integer price`);
  if (p.soldBy !== "HyperMart") errs.push(`${p.id}: soldBy must be HyperMart`);
  if (codRules.blockedProductIds.includes(p.id) && p.codAllowed) errs.push(`${p.id}: COD blocked list but codAllowed true`);
  if (!codRules.blockedProductIds.includes(p.id) && !p.codAllowed) errs.push(`${p.id}: codAllowed false but not in blocked list`);
  if (p.price > codRules.prepaidOnlyAbovePerItem && p.codAllowed) errs.push(`${p.id}: above prepaid-only limit but COD allowed`);

  const primaryImg = p.images[0]?.src;
  if (!primaryImg) errs.push(`${p.id}: missing primary image`);
  else {
    const absImg = path.join(process.cwd(), "public", primaryImg.replace(/^\/+/, ""));
    if (!fs.existsSync(absImg)) errs.push(`${p.id}: image file missing on disk: ${absImg}`);
  }
}

const initialLedger = buildInitialStockLedger();
for (const sku of SKU_CATALOG) {
  if (skuCodes.has(sku.skuCode)) errs.push(`duplicate skuCode ${sku.skuCode}`);
  skuCodes.add(sku.skuCode);
  if (barcodes.has(sku.barcode)) errs.push(`duplicate barcode ${sku.barcode}`);
  barcodes.add(sku.barcode);
  if (!isValidEan13(sku.barcode)) errs.push(`${sku.skuCode}: invalid EAN-13 barcode ${sku.barcode}`);

  const invRow = initialLedger.find((r) => r.sku === sku.skuKey && r.warehouseId === ACTIVE_WAREHOUSE_ID);
  if (!invRow) errs.push(`${sku.skuCode}: missing starting stock row for ${ACTIVE_WAREHOUSE_ID}`);
  else if (invRow.onHand < 0) errs.push(`${sku.skuCode}: negative onHand stock (${invRow.onHand})`);
}

for (const deal of DEAL_SPOTLIGHT_SLOTS) {
  if (!ids.has(deal.productId)) errs.push(`DEAL_SPOTLIGHT_SLOTS: unknown product ${deal.productId}`);
}

for (const o of offers) {
  const p = products.find((x) => x.id === o.productId);
  if (!p) { errs.push(`${o.id}: unknown product`); continue; }
  if (o.type === "near_expiry" && !["food", "beauty"].includes(p.department)) errs.push(`${o.id}: near-expiry on ${p.department}`);
  if (o.type === "clearance" && p.department !== "fashion") errs.push(`${o.id}: clearance on ${p.department}`);
  for (const c of o.cityIds) if (!cities.find((x) => x.id === c)) errs.push(`${o.id}: unknown city ${c}`);
}
for (const s of stock) if (!warehouses.find((w) => w.id === s.warehouseId)) errs.push(`stock: unknown warehouse ${s.warehouseId}`);
for (const pc of pincodes) if (!/^\d{6}$/.test(pc.pincode)) errs.push(`bad pincode ${pc.pincode}`);
for (const r of reviews) if (!products.find((p) => p.id === r.productId)) errs.push(`${r.id}: unknown product`);

console.log(`products ${CATALOG_PRODUCT_COUNT}, skus ${CATALOG_SKU_COUNT}, coimbatore stock rows ${initialLedger.length}, offers ${offers.length}, pincodes ${pincodes.length}`);
console.log(errs.length ? errs.join("\n") : "All checks passed");
process.exit(errs.length ? 1 : 0);
