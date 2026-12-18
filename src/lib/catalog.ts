import { useMemo } from "react";
import {
  products as masterProducts,
  brands,
  categories,
  departments,
  returnPolicies,
  applyCatalogOverride,
  skuCodeForProduct,
  barcodeForProduct,
} from "@/data/catalog";
import { stock, LOW_STOCK_THRESHOLD } from "@/data/inventory";
import { cities, warehouses, pincodes } from "@/data/locations";
import { offers, heroSlides } from "@/data/offers";
import { reviews } from "@/data/customers";
import type { Product, Department, Stock, PincodeArea, Category, Brand, ReturnPolicy } from "@/types";
import { availableOf, useHm } from "@/store/hm";
import { hydrateCatalogFromApi, useCatalogApiCache } from "@/lib/api/catalogue";
import { isApiDataSource } from "@/lib/api/http";

export { departments, cities, LOW_STOCK_THRESHOLD, skuCodeForProduct, barcodeForProduct };

export function liveMasterProducts(includeInactive = false): Product[] {
  if (typeof isApiDataSource === "function" && isApiDataSource()) {
    const apiState = useCatalogApiCache.getState();
    const list = apiState.products.map((p) => applyCatalogOverride(p, {}));
    return includeInactive ? list : list.filter((p) => p.active);
  }
  const ov = useHm.getState().catalogOverrides;
  const list = masterProducts.map((p) => applyCatalogOverride(p, ov));
  return includeInactive ? list : list.filter((p) => p.active);
}

/** Reactive hook for storefront components to reflect live Admin price/active edits immediately. */
export function useCatalog(warehouseId?: string) {
  const overrides = useHm((s) => s.catalogOverrides);
  const liveStock = useHm((s) => s.stock);
  const apiProducts = useCatalogApiCache((s) => s.products);
  const apiLoaded = useCatalogApiCache((s) => s.loaded);
  const apiStock = useCatalogApiCache((s) => s.stockBySku);
  return useMemo(() => {
    if (typeof isApiDataSource === "function" && isApiDataSource()) {
      const activeProducts = apiProducts.map((p) => applyCatalogOverride(p, {})).filter((p) => p.active);
      return {
        products: activeProducts,
        cityProducts: activeProducts,
        getProductById: (idOrSlug: string) =>
          activeProducts.find((p) => p.id === idOrSlug || p.slug === idOrSlug),
      };
    }
    const activeProducts = masterProducts
      .map((p) => applyCatalogOverride(p, overrides))
      .filter((p) => p.active);
    const stocked = warehouseId
      ? activeProducts.filter((p) =>
          liveStock.some((r) => r.productId === p.id && r.warehouseId === warehouseId) ||
          stock.some((r) => r.productId === p.id && r.warehouseId === warehouseId)
        )
      : activeProducts;
    return {
      products: activeProducts,
      cityProducts: stocked,
      getProductById: (idOrSlug: string) =>
        activeProducts.find((p) => p.id === idOrSlug || p.slug === idOrSlug),
    };
  }, [overrides, liveStock, warehouseId, apiProducts, apiLoaded, apiStock]);
}

export { hydrateCatalogFromApi };

export const getProduct = (slugOrId: string) =>
  liveMasterProducts().find((p) => p.slug === slugOrId || p.id === slugOrId);
export const getProductById = (idOrSlug: string) =>
  liveMasterProducts().find((p) => p.id === idOrSlug || p.slug === idOrSlug);
export const allProducts = () => liveMasterProducts();
export const getBrand = (id: string): Brand | undefined => brands.find((b) => b.id === id);
export const brandName = (p: Product) => getBrand(p.brandId)?.name ?? "";
export const getCategory = (id: string): Category | undefined => categories.find((c) => c.id === id);
export const topCategories = (d: Department) =>
  categories.filter((c) => c.department === d && c.parentId === null).sort((a, b) => a.sortOrder - b.sortOrder);

/** top-level category id for a product (walks up parent) */
export const topCategoryOf = (p: Product) => {
  let c = getCategory(p.categoryId);
  while (c?.parentId) c = getCategory(c.parentId);
  return c;
};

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
export const brandsInDepartment = (d: Department) =>
  brands.filter((b) => liveMasterProducts().some((p) => p.department === d && p.brandId === b.id));

export const getReturnPolicy = (p: Product): ReturnPolicy =>
  returnPolicies.find((r) => r.id === p.returnPolicyId) ??
  returnPolicies.find((r) => r.id === getCategory(p.categoryId)?.returnPolicyId)!;

export function getPincodeArea(pin: string): PincodeArea {
  try {
    if (typeof isApiDataSource === "function" && isApiDataSource()) {
      const cached = useCatalogApiCache.getState().pincodeCache[pin];
      if (cached) return cached;
    }
  } catch {
    // Ignore during circular CommonJS module init in Node tests
  }
  return pincodes.find((p) => p.pincode === pin) ?? {
    pincode: pin,
    area: "",
    cityId: null,
    warehouseId: null,
    serviceable: false,
    distanceBand: "C",
    sameDayFresh: false,
  };
}

export function getCity(id: string | null) { return cities.find((c) => c.id === id); }
export function getWarehouse(id: string | null) { return warehouses.find((w) => w.id === id); }
export function warehouseForCity(cityId: string) { return warehouses.find((w) => w.cityId === cityId)!; }

export type StockStatus = "in_stock" | "low" | "out" | "not_stocked";
export interface StockInfo {
  status: StockStatus;
  available: number;
  restockDate?: string;
  batch?: Stock["batch"];
}

export function getStock(productId: string, warehouseId: string, variantKey?: string): StockInfo {
  if (typeof isApiDataSource === "function" && isApiDataSource()) {
    const apiState = useCatalogApiCache.getState();
    const cleanKey = variantKey ? variantKey.replace(/\|rental$/, "") : undefined;
    const apiKeys = cleanKey
      ? [
          apiState.skuByProductVariant[`${productId}:${cleanKey}`] ??
            skuCodeForProduct(productId, cleanKey),
        ]
      : Object.entries(apiState.skuByCode)
          .filter(([, v]) => v.productId === productId)
          .map(([code]) => code);
    const fallbackKeys =
      apiKeys.length > 0
        ? apiKeys
        : Array.from(
            new Set(
              stock
                .filter((s) => s.productId === productId && s.warehouseId === warehouseId)
                .map((s) => skuCodeForProduct(productId, s.variantKey))
            )
          );
    const availRows = fallbackKeys
      .map((k) => apiState.stockBySku[k])
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (availRows.length > 0) {
      const available = availRows.reduce((sum, r) => {
        const n = typeof r.available === "number" ? r.available : r.status === "out" || r.status === "out_of_stock" ? 0 : 10;
        return sum + n;
      }, 0);
      if (available === 0) return { status: "out", available: 0 };
      if (!variantKey && availRows.length > 1) return { status: "in_stock", available };
      return { status: available <= LOW_STOCK_THRESHOLD ? "low" : "in_stock", available };
    }
  }
  const liveRows = useHm.getState().stock.filter((s) => s.productId === productId && s.warehouseId === warehouseId);
  const staticRows = stock.filter((s) => s.productId === productId && s.warehouseId === warehouseId);
  if (!liveRows.length && !staticRows.length) return { status: "not_stocked", available: 0 };

  const cleanKey = variantKey ? variantKey.replace(/\|rental$/, "") : undefined;
  const pickLive = cleanKey ? liveRows.filter((r) => r.variantKey === cleanKey) : liveRows;
  const pickStatic = cleanKey ? staticRows.filter((r) => r.variantKey === cleanKey) : staticRows;
  if (!pickLive.length && !pickStatic.length) return { status: "not_stocked", available: 0 };

  const available = pickLive.length
    ? pickLive.reduce((a, r) => a + availableOf(r), 0)
    : pickStatic.reduce((a, r) => a + r.available, 0);
  const staticFirst = pickStatic[0];
  const restock =
    pickLive.find((r) => r.restockDate)?.restockDate ??
    pickStatic.find((r) => r.restockDate)?.restockDate;
  const batch =
    staticFirst?.batch ??
    (pickLive[0]?.batchNo
      ? { batchNo: pickLive[0].batchNo, mfgDate: pickLive[0].mfgDate ?? "", expiryDate: pickLive[0].expiryDate ?? "" }
      : undefined);

  if (available === 0) return { status: "out", available, restockDate: restock, batch };
  if (!variantKey && (pickLive.length > 1 || pickStatic.length > 1)) return { status: "in_stock", available, batch };
  return { status: available <= LOW_STOCK_THRESHOLD ? "low" : "in_stock", available, batch };
}

export const variantStock = (productId: string, warehouseId: string): Stock[] => {
  const live = useHm.getState().stock.filter((s) => s.productId === productId && s.warehouseId === warehouseId);
  if (live.length > 0) {
    return live.map((r) => ({
      productId: r.productId,
      warehouseId: r.warehouseId,
      variantKey: r.variantKey,
      available: availableOf(r),
      reserved: r.reserved,
      restockDate: r.restockDate,
      batch: r.batchNo ? { batchNo: r.batchNo, mfgDate: r.mfgDate ?? "", expiryDate: r.expiryDate ?? "" } : undefined,
    }));
  }
  return stock.filter((s) => s.productId === productId && s.warehouseId === warehouseId);
};

export const isStockedIn = (p: Product, warehouseId: string) =>
  useHm.getState().stock.some((s) => s.productId === p.id && s.warehouseId === warehouseId) ||
  stock.some((s) => s.productId === p.id && s.warehouseId === warehouseId);

export const productsInCity = (warehouseId: string) =>
  liveMasterProducts().filter((p) => isStockedIn(p, warehouseId));

export const offersFor = (cityId: string, now: number) => {
  if (typeof isApiDataSource === "function" && isApiDataSource()) {
    const apiState = useCatalogApiCache.getState();
    const serverNow = now + apiState.serverOffsetMs;
    const source = apiState.loaded ? apiState.offers : offers;
    return source.filter(
      (o) => o.cityIds.includes(cityId) && Date.parse(o.startsAt) <= serverNow && serverNow < Date.parse(o.endsAt)
    );
  }
  return offers.filter((o) => o.cityIds.includes(cityId) && Date.parse(o.startsAt) <= now && now < Date.parse(o.endsAt));
};

export const heroSlidesFor = (cityId: string) =>
  heroSlides.filter((h) => h.cityIds === "all" || h.cityIds.includes(cityId));

export const reviewsFor = (productId: string) => reviews.filter((r) => r.productId === productId);

export const citiesStocking = (p: Product) =>
  warehouses.filter((w) => isStockedIn(p, w.id)).map((w) => getCity(w.cityId)!.name);
