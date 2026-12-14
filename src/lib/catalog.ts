// Data access layer. Screens use these functions, never src/mocks directly.
import {
  products, brands, categories, departments, returnPolicies, stock, cities, warehouses, pincodes,
  offers, heroSlides, reviews, LOW_STOCK_THRESHOLD,
} from "@/mocks";
import type { Product, Department, Stock, PincodeArea, Category, Brand, ReturnPolicy } from "@/types";

export { departments, cities, LOW_STOCK_THRESHOLD };

export const getProduct = (slugOrId: string) => products.find((p) => p.slug === slugOrId || p.id === slugOrId);
export const getProductById = (idOrSlug: string) => products.find((p) => p.id === idOrSlug || p.slug === idOrSlug);
export const allProducts = () => products;
export const getBrand = (id: string): Brand | undefined => brands.find((b) => b.id === id);
export const brandName = (p: Product) => getBrand(p.brandId)?.name ?? "";
export const getCategory = (id: string): Category | undefined => categories.find((c) => c.id === id);
export const topCategories = (d: Department) => categories.filter((c) => c.department === d && c.parentId === null).sort((a, b) => a.sortOrder - b.sortOrder);
/** top-level category id for a product (walks up parent) */
export const topCategoryOf = (p: Product) => { let c = getCategory(p.categoryId); while (c?.parentId) c = getCategory(c.parentId); return c; };

/** Accurate product counts keyed by both leaf categoryId and ancestor top-level category id (without double counting). */
export function countDepartmentCategories(items: Product[]): Record<string, number> {
  const counts: Record<string, number> = {};
  items.forEach((p) => {
    counts[p.categoryId] = (counts[p.categoryId] || 0) + 1;
    const top = topCategoryOf(p);
    if (top && top.id !== p.categoryId) {
      counts[top.id] = (counts[top.id] || 0) + 1;
    }
  });
  return counts;
}
export const getDepartment = (d: string) => departments.find((x) => x.id === d);
export const brandsInDepartment = (d: Department) => brands.filter((b) => products.some((p) => p.department === d && p.brandId === b.id));

export const getReturnPolicy = (p: Product): ReturnPolicy =>
  returnPolicies.find((r) => r.id === p.returnPolicyId) ?? returnPolicies.find((r) => r.id === getCategory(p.categoryId)?.returnPolicyId)!;

export const getPincodeArea = (pin: string): PincodeArea =>
  pincodes.find((p) => p.pincode === pin) ?? { pincode: pin, area: "", cityId: null, warehouseId: null, serviceable: false, distanceBand: "C", sameDayFresh: false };
export const getCity = (id: string | null) => cities.find((c) => c.id === id);
export const getWarehouse = (id: string | null) => warehouses.find((w) => w.id === id);
export const warehouseForCity = (cityId: string) => warehouses.find((w) => w.cityId === cityId)!;

export type StockStatus = "in_stock" | "low" | "out" | "not_stocked";
export interface StockInfo { status: StockStatus; available: number; restockDate?: string; batch?: Stock["batch"] }

/** Stock changes made in the staff portals (orders, returns, counts), keyed "productId@warehouseId@variantKey".
 *  The shared hub (store/hub.ts) keeps this in sync, so the shop shows the same stock as the warehouse. */
let stockDeltas: Record<string, number> = {};
export const setStockDeltas = (deltas: Record<string, number>) => { stockDeltas = deltas; };
export const stockKey = (productId: string, warehouseId: string, variantKey: string) => `${productId}@${warehouseId}@${variantKey}`;

export function getStock(productId: string, warehouseId: string, variantKey?: string): StockInfo {
  const rows = stock
    .filter((s) => s.productId === productId && s.warehouseId === warehouseId)
    .map((r) => {
      const d = stockDeltas[stockKey(r.productId, r.warehouseId, r.variantKey)];
      return d ? { ...r, available: Math.max(0, r.available + d) } : r;
    });
  if (!rows.length) return { status: "not_stocked", available: 0 };
  const cleanKey = variantKey ? variantKey.replace(/\|rental$/, "") : undefined;
  const pick = cleanKey ? rows.filter((r) => r.variantKey === cleanKey) : rows;
  if (!pick.length) return { status: "not_stocked", available: 0 };
  const available = pick.reduce((a, r) => a + r.available, 0);
  const row = pick[0];
  const restock = pick.find((r) => r.restockDate)?.restockDate;
  if (available === 0) return { status: "out", available, restockDate: restock, batch: row.batch };
  if (!variantKey && pick.length > 1) return { status: "in_stock", available, batch: row.batch };
  return { status: available <= LOW_STOCK_THRESHOLD ? "low" : "in_stock", available, batch: row.batch };
}
export const variantStock = (productId: string, warehouseId: string) => stock.filter((s) => s.productId === productId && s.warehouseId === warehouseId);
export const isStockedIn = (p: Product, warehouseId: string) => stock.some((s) => s.productId === p.id && s.warehouseId === warehouseId);
export const productsInCity = (warehouseId: string) => products.filter((p) => isStockedIn(p, warehouseId));

export const offersFor = (cityId: string, now: number) =>
  offers.filter((o) => o.cityIds.includes(cityId) && Date.parse(o.startsAt) <= now && now < Date.parse(o.endsAt));
export const heroSlidesFor = (cityId: string) => heroSlides.filter((h) => h.cityIds === "all" || h.cityIds.includes(cityId));
export const reviewsFor = (productId: string) => reviews.filter((r) => r.productId === productId);
export const citiesStocking = (p: Product) => warehouses.filter((w) => isStockedIn(p, w.id)).map((w) => getCity(w.cityId)!.name);
