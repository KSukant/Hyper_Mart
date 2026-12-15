import {
  departments,
  categories,
  brands,
  returnPolicies,
} from "@/mocks/catalog";
import { products, productById, productBySlug } from "@/mocks/products";
import { stock, variantKeysFor } from "@/mocks/stock";
import type { Product } from "@/types";
import type { AdminProduct } from "@/types/admin";
import type { CatalogOverride, HmStockRecord } from "@/store/hmTypes";

export {
  departments,
  categories,
  brands,
  returnPolicies,
  products,
  productById,
  productBySlug,
};

/** Compute valid EAN-13 check digit for a 12-digit string. */
export function ean13CheckDigit(twelveDigits: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = Number(twelveDigits[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/** Deterministic valid 13-digit GS1 India (890) EAN-13 barcode for sequence number >= 1. */
export function makeEan13(seq: number): string {
  const prefix12 = `890${String(seq).padStart(9, "0")}`;
  return `${prefix12}${ean13CheckDigit(prefix12)}`;
}

/** Validate format and EAN-13 check digit. */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  const expected = ean13CheckDigit(code.slice(0, 12));
  return Number(code[12]) === expected;
}

export interface CatalogSku {
  seq: number;
  skuKey: string; // `${productId}:${variantKey}`
  skuCode: string; // e.g. HM-FOOD001-DEF
  barcode: string; // 13-digit valid EAN-13 e.g. 8900000000018
  productId: string;
  variantKey: string;
  productName: string;
  skuName: string;
  department: "food" | "fashion" | "beauty" | "electronics";
  categoryId: string;
  brandId: string;
  brandName: string;
  price: number;
  mrp: number;
  memberPrice?: number;
  gstRatePct: number;
  returnPolicyId: string;
  soldByWeight: boolean;
  estimatedWeightKg: number;
  serialTracked: boolean;
  image: string;
  size?: string;
  colour?: string;
  shade?: string;
}

let skuSeq = 0;
const builtSkus: CatalogSku[] = [];
const skuByKey = new Map<string, CatalogSku>();

for (const p of products) {
  const bName = brands.find((b) => b.id === p.brandId)?.name ?? p.brandId;
  const prodPrefix = p.id.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const keys = variantKeysFor(p);
  const soldByWeight = p.attrs.department === "food" ? Boolean(p.attrs.soldByWeight) : false;
  const serialTracked =
    p.attrs.department === "electronics" ? Boolean(p.attrs.serialTracked) : false;

  for (const vk of keys) {
    skuSeq += 1;
    const varSuffix = vk === "default" ? "DEF" : vk.replace(/[^a-z0-9]/gi, "").toUpperCase();
    const skuKey = `${p.id}:${vk}`;
    const skuCode = `HM-${prodPrefix}-${varSuffix}`;
    const barcode = makeEan13(skuSeq);
    const parts = vk.includes("|") ? vk.split("|") : undefined;
    const entry: CatalogSku = {
      seq: skuSeq,
      skuKey,
      skuCode,
      barcode,
      productId: p.id,
      variantKey: vk,
      productName: p.name,
      skuName: vk === "default" ? p.name : `${p.name} (${vk})`,
      department: p.department,
      categoryId: p.categoryId,
      brandId: p.brandId,
      brandName: bName,
      price: p.price,
      mrp: p.mrp,
      memberPrice: p.memberPrice,
      gstRatePct: p.gstRatePct,
      returnPolicyId: p.returnPolicyId,
      soldByWeight,
      estimatedWeightKg: p.weightKg,
      serialTracked,
      image: p.images[0]?.src ?? "",
      size: parts?.[0],
      colour: parts?.[1],
      shade: vk.startsWith("shade:") ? vk.slice(6) : undefined,
    };
    builtSkus.push(entry);
    skuByKey.set(skuKey, entry);
  }
}

export const SKU_CATALOG: CatalogSku[] = builtSkus;
export const CATALOG_PRODUCT_COUNT = products.length;
export const CATALOG_SKU_COUNT = SKU_CATALOG.length;

export function skuFor(productId: string, variant = "default"): CatalogSku | undefined {
  return (
    skuByKey.get(`${productId}:${variant}`) ??
    skuByKey.get(`${productId}:${variant.replace(/\|rental$/, "")}`) ??
    builtSkus.find((s) => s.productId === productId)
  );
}

export function barcodeForProduct(productId: string, variant = "default"): string {
  const found = skuFor(productId, variant);
  if (found) return found.barcode;
  const prodIdx = Math.max(1, products.findIndex((p) => p.id === productId) + 1);
  return makeEan13(9000 + prodIdx);
}

export function skuCodeForProduct(productId: string, variant = "default"): string {
  const found = skuFor(productId, variant);
  if (found) return found.skuCode;
  const cleanId = productId.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const cleanVar = variant === "default" ? "DEF" : variant.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return `HM-${cleanId}-${cleanVar}`;
}

export function applyCatalogOverride(
  p: Product,
  overrides?: Record<string, CatalogOverride>
): Product & { active: boolean } {
  const ov = overrides?.[p.id];
  if (!ov) return { ...p, active: true };
  return {
    ...p,
    name: ov.name ?? p.name,
    description: ov.description ?? p.description,
    price: ov.price ?? p.price,
    mrp: ov.mrp ?? p.mrp,
    memberPrice: ov.memberPrice !== undefined ? ov.memberPrice : p.memberPrice,
    active: ov.active !== false,
  };
}

export function buildAdminProducts(
  overrides?: Record<string, CatalogOverride>,
  liveStock?: HmStockRecord[]
): AdminProduct[] {
  return products.map((raw) => {
    const p = applyCatalogOverride(raw, overrides);
    const brandName = brands.find((b) => b.id === p.brandId)?.name ?? p.brandId;
    const catName = categories.find((c) => c.id === p.categoryId)?.name ?? p.categoryId;
    const prodSkus = SKU_CATALOG.filter((s) => s.productId === p.id);

    const stockOfVariant = (vk: string) => {
      if (liveStock && liveStock.length > 0) {
        return liveStock
          .filter((r) => r.productId === p.id && r.variantKey === vk && r.warehouseId === "wh-cbe-01")
          .reduce(
            (sum, r) => sum + Math.max(0, r.onHand - r.reserved - r.picked - r.packed - r.damaged),
            0
          );
      }
      return stock
        .filter((x) => x.productId === p.id && x.variantKey === vk && x.warehouseId === "wh-cbe-01")
        .reduce((acc, x) => acc + x.available, 0);
    };

    const variants = prodSkus.map((s) => ({
      sku: s.skuCode,
      barcode: s.barcode,
      variantKey: s.variantKey,
      color: s.colour ?? s.shade,
      size: s.size ?? p.unit,
      price: p.price,
      stock: stockOfVariant(s.variantKey),
    }));

    const totalAvailable = variants.reduce((sum, v) => sum + v.stock, 0);

    return {
      id: p.id,
      name: p.name,
      sku: prodSkus[0]?.skuCode ?? skuCodeForProduct(p.id),
      brand: brandName,
      category: `${p.department.charAt(0).toUpperCase() + p.department.slice(1)} > ${catName}`,
      domain: p.department,
      packSize: p.unit,
      price: p.price,
      compareAtPrice: p.mrp,
      stock: totalAvailable,
      offer: p.memberPrice ? `Member ₹${p.memberPrice}` : undefined,
      status: p.active ? "Active" : "Draft",
      image: p.images[0]?.src ?? "",
      description: p.description,
      lowStockThreshold: 5,
      variants,
      compliance: {
        meetsStandards: true,
        nonHazardous: !p.handling.includes("fragile"),
        packagingComplies: true,
      },
    };
  });
}

/** Derive static baseline AdminProduct catalog entries directly from master catalog & Coimbatore inventory. */
export const MASTER_ADMIN_PRODUCTS: AdminProduct[] = buildAdminProducts();
