import { create } from "zustand";
import { products as masterProducts, skuCodeForProduct } from "@/data/catalog";
import { stock as staticStock } from "@/data/inventory";
import { offers as staticOffers } from "@/data/offers";
import { pincodes as staticPincodes } from "@/data/locations";
import type { DeliverySlot, FreshnessInfo, Offer, PincodeArea, Product } from "@/types";
import { codRules, deliveryRules } from "@/mocks/rules";
import { apiRequest } from "./http";
import { paiseToRupees, rupeesToPaise } from "./mappers";
import {
  mapProductBeauty,
  mapSkuBeauty,
  type BeautyBatchInfo,
  type BeautyProductSkuItem,
  type BeautyTrustData,
} from "./beautyReal";
import type { ApiResult } from "./types";

export interface BackendStockAvail {
  skuCode: string;
  warehouseCode: string;
  available: number;
  status: string;
  lowStockLabel?: string | null;
}

export interface BackendOfferItem {
  offerCode: string;
  title?: string;
  label?: string;
  productCode: string;
  discountType?: string;
  discountValue?: number;
  offerType?: string;
  discountPct?: number;
  memberExtraPct?: number;
  stackable?: boolean;
  startsAt: string;
  endsAt: string;
  cityCodes?: string[];
}

export interface BackendProductSummary {
  productCode: string;
  slug: string;
  name: string;
  department: string;
  categoryCode: string;
  brandCode: string;
  unit?: string;
  codAllowed: boolean;
  subscribable?: boolean;
  handling?: string[];
  tags?: string[];
  primaryImage?: string | null;
  defaultSkuCode: string;
  availability: {
    inStock: boolean;
    status: string;
    lowStockLabel?: string | null;
  };
  priceInfo: {
    mrpPaise: number;
    pricePaise: number;
    finalPricePaise: number;
    memberPricePaise?: number | null;
    discountPct?: number;
    savingPaise?: number;
    offerCode?: string | null;
    offerLabel?: string | null;
  };
}

export interface BackendProductDetail extends BackendProductSummary {
  description?: string;
  returnPolicyId?: string;
  gstRatePct?: number;
  images?: Array<{ src: string; alt: string }>;
  skus?: Array<{
    skuId?: string;
    skuCode: string;
    variantKey: string;
    skuName?: string;
    soldByWeight?: boolean;
    availability?: { inStock: boolean; status: string; lowStockLabel?: string | null; available?: number };
    priceInfo?: BackendProductSummary["priceInfo"] | null;
    beauty?: Record<string, unknown>;
  }>;
  beauty?: Record<string, unknown>;
  trust?: BeautyTrustData;
  batchInfo?: BeautyBatchInfo;
  freshnessInfo?: FreshnessInfo;
  tryOnAvailable?: boolean;
}

interface CatalogApiCacheState {
  loaded: boolean;
  products: Product[];
  offers: Offer[];
  stockBySku: Record<string, BackendStockAvail>;
  skuByCode: Record<string, { productId: string; variantKey: string }>;
  skuByProductVariant: Record<string, string>;
  pincodeCache: Record<string, PincodeArea>;
  slotsByPincode: Record<string, DeliverySlot[]>;
  serverOffsetMs: number;
}

export const useCatalogApiCache = create<CatalogApiCacheState>(() => ({
  loaded: false,
  products: masterProducts,
  offers: ([]),
  stockBySku: {},
  skuByCode: {},
  skuByProductVariant: {},
  pincodeCache: {},
  slotsByPincode: {},
  serverOffsetMs: 0,
}));

export async function fetchProductsApi(params?: {
  department?: string;
  category?: string;
  brand?: string;
  q?: string;
  sort?: string;
  limit?: number;
}): Promise<ApiResult<{ items: BackendProductSummary[]; total: number }>> {
  const qs = new URLSearchParams();
  if (params?.department) qs.set("department", params.department);
  if (params?.category) qs.set("category", params.category);
  if (params?.brand) qs.set("brand", params.brand);
  if (params?.q) qs.set("q", params.q);
  if (params?.sort) qs.set("sort", params.sort);
  qs.set("limit", String(params?.limit ?? 100));
  return apiRequest<{ items: BackendProductSummary[]; total: number }>(
    "GET",
    `/catalogue/products?${qs.toString()}`
  );
}

export async function fetchOffersApi(): Promise<
  ApiResult<{ items?: BackendOfferItem[]; offers?: BackendOfferItem[]; serverNow?: string }>
> {
  return apiRequest<{ items?: BackendOfferItem[]; offers?: BackendOfferItem[]; serverNow?: string }>(
    "GET",
    "/catalogue/offers"
  );
}

export async function fetchAvailabilityApi(
  skuCodes: string[],
  warehouseCode = "wh-cbe-01"
): Promise<ApiResult<{ items: BackendStockAvail[] }>> {
  const qs = new URLSearchParams();
  if (skuCodes.length) qs.set("skuCodes", skuCodes.join(","));
  qs.set("warehouseCode", warehouseCode);
  return apiRequest<{ items: BackendStockAvail[] }>("GET", `/inventory/availability?${qs.toString()}`);
}

export async function checkPincodeApi(pincode: string): Promise<ApiResult<PincodeArea>> {
  const res = await apiRequest<{
    pincode: string;
    serviceable: boolean;
    area?: string;
    cityCode?: string;
    warehouseCode?: string;
    codAllowed?: boolean;
    codEligible?: boolean;
    codReason?: string | null;
    distanceBand?: "A" | "B" | "C";
    sameDayFresh?: boolean;
    reason?: string;
  }>("GET", `/locations/check?pincode=${encodeURIComponent(pincode)}`);
  if (!res.ok) return res;
  const d = res.data;
  const mapped: PincodeArea = {
    pincode: d.pincode,
    area: d.area ?? (d.serviceable ? "Coimbatore" : "Outside coverage"),
    cityId: d.cityCode ?? (d.serviceable ? "cbe" : null),
    warehouseId: d.warehouseCode ?? (d.serviceable ? "wh-cbe-01" : null),
    serviceable: Boolean(d.serviceable),
    sameDayFresh: Boolean(d.sameDayFresh ?? d.serviceable),
    distanceBand: d.distanceBand ?? (d.codAllowed ? "A" : "C"),
    codAvailable: d.codEligible ?? d.codAllowed,
    codReason: d.codReason ?? null,
  };
  useCatalogApiCache.setState((s) => ({
    pincodeCache: { ...s.pincodeCache, [d.pincode]: mapped },
  }));
  return { ok: true, data: mapped };
}

interface BackendSlot {
  slotCode: string;
  label: string;
  from?: string;
  to?: string;
  window?: string;
  startHour?: number;
  endHour?: number;
  cutoffMinutesBefore?: number;
  sameDayAllowed?: boolean;
  allowedHandling?: string[];
  capacityPerWarehouse?: number;
  feePaise?: number;
  active?: boolean;
}

export async function fetchDeliverySlotsApi(
  pincode: string,
  date?: string
): Promise<ApiResult<DeliverySlot[]>> {
  const qs = new URLSearchParams({ pincode });
  if (date) qs.set("date", date);
  const res = await apiRequest<{
    items?: BackendSlot[];
    slots?: BackendSlot[];
  }>("GET", `/locations/slots?${qs.toString()}`);
  if (!res.ok) return res;
  const rawList = res.data.items ?? res.data.slots ?? [];
  const hour = (h: number | undefined, fallback: number) => `${String(h ?? fallback).padStart(2, "0")}:00`;
  const mapped: DeliverySlot[] = rawList.map((sl) => ({
    id: sl.slotCode,
    label: sl.label,
    // Backend slot rules are authoritative: checkout rejects a slot whose
    // allowedHandling does not cover every item in the cart.
    from: sl.from ?? hour(sl.startHour, 9),
    to: sl.to ?? hour(sl.endHour, 12),
    cutoffMinutesBefore: sl.cutoffMinutesBefore ?? 60,
    sameDayAllowed: sl.sameDayAllowed ?? true,
    allowedHandling: (sl.allowedHandling as DeliverySlot["allowedHandling"] | undefined) ?? [
      "standard",
      "chilled",
      "heavy",
      "heat_sensitive",
    ],
    capacityPerWarehouse: sl.capacityPerWarehouse ?? 100,
  }));
  useCatalogApiCache.setState((s) => ({
    slotsByPincode: { ...s.slotsByPincode, [pincode]: mapped },
  }));
  return { ok: true, data: mapped };
}

export async function quotePricingApi(input: {
  items: Array<{ skuCode: string; qty: number }>;
  pincode: string;
  slotCode?: string;
  paymentMethod?: string;
  isMember?: boolean;
}) {
  return apiRequest<{
    itemsTotalPaise: number;
    discountPaise: number;
    deliveryFeePaise: number;
    codFeePaise: number;
    coldChainFeePaise: number;
    heavyFeePaise: number;
    payablePaise: number;
    gstTotalPaise: number;
    cgstPaise: number;
    sgstPaise: number;
  }>("POST", "/pricing/quote", {
    items: input.items,
    pincode: input.pincode,
    slotCode: input.slotCode ?? "SLOT-01",
    paymentMethod: input.paymentMethod ?? "upi",
    isMember: Boolean(input.isMember),
  });
}

function toFrontendProduct(
  bp: BackendProductSummary | BackendProductDetail,
  existing?: Product
): Product {
  const detail = bp as BackendProductDetail;
  const pi = bp.priceInfo ?? detail.skus?.[0]?.priceInfo;
  const basePrice = paiseToRupees(pi?.pricePaise ?? 0);
  const baseMrp = paiseToRupees(pi?.mrpPaise ?? pi?.pricePaise ?? 0);
  const baseMember =
    pi?.memberPricePaise != null ? paiseToRupees(pi.memberPricePaise) : undefined;
  const beautyMapped = detail.beauty ? mapProductBeauty(detail.beauty) : undefined;
  const beautySkusMapped: BeautyProductSkuItem[] | undefined =
    detail.skus && (bp.department === "beauty" || existing?.department === "beauty")
      ? detail.skus.map((sk) => ({
          skuId: sk.skuId,
          skuCode: sk.skuCode,
          variantKey: sk.variantKey,
          skuName: sk.skuName,
          priceRupees: paiseToRupees(sk.priceInfo?.finalPricePaise ?? sk.priceInfo?.pricePaise ?? 0),
          mrpRupees: paiseToRupees(sk.priceInfo?.mrpPaise ?? sk.priceInfo?.pricePaise ?? 0),
          inStock: Boolean(sk.availability?.inStock ?? true),
          available: typeof sk.availability?.available === "number" ? sk.availability.available : sk.availability?.inStock ? 10 : 0,
          beauty: mapSkuBeauty(sk.beauty),
        }))
      : undefined;

  if (existing) {
    return {
      ...existing,
      name: bp.name || existing.name,
      codAllowed: bp.codAllowed,
      subscribable: bp.subscribable ?? existing.subscribable,
      price: basePrice || existing.price,
      mrp: baseMrp || existing.mrp,
      memberPrice: baseMember ?? existing.memberPrice,
      ...(beautyMapped !== undefined ? { beauty: beautyMapped } : {}),
      ...(detail.trust !== undefined ? { beautyTrust: detail.trust } : {}),
      ...(detail.batchInfo !== undefined ? { beautyBatchInfo: detail.batchInfo } : {}),
      ...(detail.freshnessInfo !== undefined ? { freshnessInfo: detail.freshnessInfo } : {}),
      ...(beautySkusMapped !== undefined ? { beautySkus: beautySkusMapped } : {}),
      ...(detail.tryOnAvailable !== undefined ? { tryOnAvailable: detail.tryOnAvailable } : {}),
    };
  }
  const dept = (bp.department === "food" || bp.department === "fashion" || bp.department === "beauty" || bp.department === "electronics"
    ? bp.department
    : "food") as Product["department"];
  const imgSrc = detail.images?.[0]?.src || bp.primaryImage || "/images/placeholder.jpg";
  return {
    id: bp.productCode,
    slug: bp.slug,
    name: bp.name,
    brandId: bp.brandCode,
    soldBy: "HyperMart",
    department: dept,
    categoryId: bp.categoryCode,
    description: detail.description ?? bp.name,
    highlights: [],
    images: [{ src: imgSrc, alt: bp.name, kind: "main" }],
    unit: bp.unit ?? "1 unit",
    mrp: baseMrp || basePrice,
    price: basePrice,
    memberPrice: baseMember,
    gstRatePct: (detail.gstRatePct as Product["gstRatePct"]) ?? 12,
    hsn: "0000",
    rating: 4.5,
    ratingCount: 0,
    returnPolicyId: detail.returnPolicyId ?? "rp-packaged-food",
    manufacturer: { name: "HyperMart", address: "Coimbatore, TN", countryOfOrigin: "India" },
    weightKg: 0.5,
    packedDimensionsCm: { l: 15, w: 10, h: 10 },
    handling: (bp.handling as Product["handling"]) ?? ["standard"],
    codAllowed: bp.codAllowed,
    subscribable: Boolean(bp.subscribable),
    maxQtyPerOrder: 10,
    tags: bp.tags ?? [],
    attrs: { department: dept } as unknown as Product["attrs"],
    ...(beautyMapped !== undefined ? { beauty: beautyMapped } : {}),
    ...(detail.trust !== undefined ? { beautyTrust: detail.trust } : {}),
    ...(detail.batchInfo !== undefined ? { beautyBatchInfo: detail.batchInfo } : {}),
    ...(detail.freshnessInfo !== undefined ? { freshnessInfo: detail.freshnessInfo } : {}),
    ...(beautySkusMapped !== undefined ? { beautySkus: beautySkusMapped } : {}),
    ...(detail.tryOnAvailable !== undefined ? { tryOnAvailable: detail.tryOnAvailable } : {}),
  };
}

export async function fetchProductDetailApi(slug: string): Promise<ApiResult<BackendProductDetail>> {
  const res = await apiRequest<BackendProductDetail>(
    "GET",
    `/catalogue/products/${encodeURIComponent(slug)}`
  );
  if (!res.ok) return res;
  const bp = res.data;
  useCatalogApiCache.setState((s) => {
    const existing = s.products.find((p) => p.slug === bp.slug || p.id === bp.productCode);
    const mapped = toFrontendProduct(bp, existing);
    const nextProducts = existing
      ? s.products.map((p) => (p.id === existing.id ? mapped : p))
      : [...s.products, mapped];
    const nextSkuByCode = { ...s.skuByCode };
    const nextSkuByPv = { ...s.skuByProductVariant };
    const nextStockBySku = { ...s.stockBySku };
    if (bp.defaultSkuCode) {
      nextSkuByCode[bp.defaultSkuCode] = { productId: mapped.id, variantKey: "default" };
      nextSkuByPv[`${mapped.id}:default`] = bp.defaultSkuCode;
    }
    for (const sk of bp.skus ?? []) {
      const vk = sk.variantKey || "default";
      nextSkuByCode[sk.skuCode] = { productId: mapped.id, variantKey: vk };
      nextSkuByPv[`${mapped.id}:${vk}`] = sk.skuCode;
      if (sk.availability) {
        const av =
          typeof sk.availability.available === "number"
            ? sk.availability.available
            : sk.availability.inStock
              ? 10
              : 0;
        nextStockBySku[sk.skuCode] = {
          skuCode: sk.skuCode,
          warehouseCode: "wh-cbe-01",
          available: av,
          status: sk.availability.status,
          lowStockLabel: sk.availability.lowStockLabel,
        };
      }
    }
    return {
      products: nextProducts,
      skuByCode: nextSkuByCode,
      skuByProductVariant: nextSkuByPv,
      stockBySku: nextStockBySku,
    };
  });
  return res;
}

/** The customer-visible rules the Admin controls (fees, thresholds, COD). Applied onto the storefront's rule objects. */
export async function syncPricingRulesFromApi(): Promise<void> {
  
  const res = await apiRequest<{
    deliveryRules: {
      freeDeliveryThresholdPaise: number;
      memberFreeDeliveryThresholdPaise: number;
      smallOrderMinimumPaise: number;
      baseFeeByBandPaise: Record<"A" | "B" | "C", number>;
      coldChainFeePaise: number;
      heavyItemFeePaise: number;
    };
    codRules: { enabled: boolean; feePaise: number; maxOrderValuePaise: number | null };
  }>("GET", "/pricing/rules");
  if (!res.ok) return;
  const d = res.data.deliveryRules;
  deliveryRules.freeDeliveryThreshold = paiseToRupees(d.freeDeliveryThresholdPaise);
  deliveryRules.memberFreeDeliveryThreshold = paiseToRupees(d.memberFreeDeliveryThresholdPaise);
  deliveryRules.smallOrderMinimum = paiseToRupees(d.smallOrderMinimumPaise);
  deliveryRules.baseFeeByBand = {
    A: paiseToRupees(d.baseFeeByBandPaise.A),
    B: paiseToRupees(d.baseFeeByBandPaise.B),
    C: paiseToRupees(d.baseFeeByBandPaise.C),
  };
  deliveryRules.coldChainFee = paiseToRupees(d.coldChainFeePaise);
  deliveryRules.heavyItemFee = paiseToRupees(d.heavyItemFeePaise);
  const c = res.data.codRules;
  codRules.enabled = c.enabled;
  codRules.fee = paiseToRupees(c.feePaise);
  codRules.maxOrderValue = c.maxOrderValuePaise == null ? Number.POSITIVE_INFINITY : paiseToRupees(c.maxOrderValuePaise);
}

export async function hydrateCatalogFromApi(warehouseCode = "wh-cbe-01"): Promise<void> {
  

  const [prodRes, offerRes] = await Promise.all([
    fetchProductsApi({ limit: 100 }),
    fetchOffersApi(),
    syncPricingRulesFromApi(),
  ]);

  const bySlug = new Map<string, BackendProductSummary>();
  if (prodRes.ok) {
    for (const item of prodRes.data.items) {
      bySlug.set(item.slug, item);
    }
  }

  const skuByCode: Record<string, { productId: string; variantKey: string }> = {};
  const skuByProductVariant: Record<string, string> = {};
  const mergedProducts: Product[] = [];
  const seenSlugs = new Set<string>();

  for (const p of masterProducts) {
    const bp = bySlug.get(p.slug);
    seenSlugs.add(p.slug);
    const prod = bp ? toFrontendProduct(bp, p) : p;
    mergedProducts.push(prod);
    if (bp?.defaultSkuCode) {
      skuByCode[bp.defaultSkuCode] = { productId: prod.id, variantKey: "default" };
      skuByProductVariant[`${prod.id}:default`] = bp.defaultSkuCode;
    }
  }

  if (prodRes.ok) {
    for (const bp of prodRes.data.items) {
      if (seenSlugs.has(bp.slug)) continue;
      const prod = toFrontendProduct(bp);
      mergedProducts.push(prod);
      if (bp.defaultSkuCode) {
        skuByCode[bp.defaultSkuCode] = { productId: prod.id, variantKey: "default" };
        skuByProductVariant[`${prod.id}:default`] = bp.defaultSkuCode;
      }
    }
  }

  const allSkuCodes = Array.from(
    new Set([
      ...Object.keys(skuByCode),
      ...masterProducts.flatMap((p) => {
        const keys = staticStock
          .filter((s) => s.productId === p.id)
          .map((s) => skuCodeForProduct(p.id, s.variantKey));
        return keys.length > 0 ? keys : [skuCodeForProduct(p.id, "default")];
      }),
    ])
  );
  const availRes = await fetchAvailabilityApi(allSkuCodes, warehouseCode);

  const stockMap: Record<string, BackendStockAvail> = {};
  if (prodRes.ok) {
    for (const bp of prodRes.data.items) {
      if (bp.defaultSkuCode && bp.availability) {
        stockMap[bp.defaultSkuCode] = {
          skuCode: bp.defaultSkuCode,
          warehouseCode,
          available: bp.availability.inStock ? 10 : 0,
          status: bp.availability.status,
          lowStockLabel: bp.availability.lowStockLabel,
        };
      }
    }
  }
  if (availRes.ok) {
    for (const row of availRes.data.items) {
      const r = row as BackendStockAvail & { inStock?: boolean };
      stockMap[r.skuCode] = {
        ...r,
        available:
          typeof r.available === "number"
            ? r.available
            : r.inStock || r.status === "in_stock" || r.status === "low"
              ? 10
              : 0,
      };
    }
  }

  let nextOffers: Offer[] = [];
  let serverOffsetMs = 0;
  if (offerRes.ok) {
    if (offerRes.data.serverNow) {
      const parsed = Date.parse(offerRes.data.serverNow);
      if (!Number.isNaN(parsed)) {
        serverOffsetMs = parsed - Date.now();
      }
    }
    const offerItems = offerRes.data.items ?? offerRes.data.offers ?? [];
    if (offerItems.length > 0) {
      const mappedOffers: Offer[] = offerItems.map((o) => {
        const localProd = mergedProducts.find((mp) => mp.id === o.productCode);
        return {
          id: o.offerCode,
          productId: localProd ? localProd.id : o.productCode,
          cityIds: o.cityCodes ?? ["cbe"],
          type: (o.offerType === "member" ? "member" : "deal") as Offer["type"],
          label: o.label ?? o.title ?? o.offerCode,
          discountPct:
            o.discountPct ?? (o.discountType === "flat" ? 0 : (o.discountValue ?? 0)),
          memberExtraPct: o.memberExtraPct || undefined,
          startsAt: o.startsAt,
          endsAt: o.endsAt,
        };
      });
      nextOffers = mappedOffers;
    }
  }

  useCatalogApiCache.setState((prev) => ({
    loaded: true,
    products: mergedProducts,
    offers: nextOffers,
    stockBySku: stockMap,
    skuByCode: { ...prev.skuByCode, ...skuByCode },
    skuByProductVariant: { ...prev.skuByProductVariant, ...skuByProductVariant },
    serverOffsetMs,
  }));
}

export function getStaticOrCachedPincode(pin: string): PincodeArea | undefined {
  return (
    useCatalogApiCache.getState().pincodeCache[pin] ??
    staticPincodes.find((p) => p.pincode === pin)
  );
}

export { rupeesToPaise };
