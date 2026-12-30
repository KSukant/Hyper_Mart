import { apiRequest } from "@/lib/api/http";

export interface BeautyClaim {
  key: string;
  label: string;
  source: "brand_claim" | "document";
  documentId?: string | null;
}

export interface BeautyProductData {
  beautyType: string;
  ingredients: string[];
  allergens: string[];
  fragranceFree: boolean | null;
  actives: string[];
  howToUse: string;
  whoShouldAvoid: string | null;
  patchTestAdvised: boolean | null;
  claims: BeautyClaim[];
  paoMonths: number | null;
  usesPerPack: number | null;
  estimatedDaysPerPack: number | null;
  routineStep: string | null;
  routineTime: "am" | "pm" | "both" | null;
  manufacturerName: string | null;
  manufacturerAddress: string | null;
  customerCareEmail: string | null;
  customerCarePhone: string | null;
  contentReviewedAt?: string | null;
  contentReviewedBy?: string | null;
}

export interface BeautySkuData {
  shadeName: string | null;
  shadeHex: string | null;
  shadeFamily: string | null;
  undertone: "cool" | "warm" | "neutral" | "olive" | null;
  finish: string | null;
  packSize: number | null;
  packUnit: "ml" | "g" | "pcs" | null;
  format: "full" | "mini" | "sample";
  sampleOfSkuId: string | null;
  tryOnArea?: "lips" | "lip_liner" | "cheeks" | "eyelids" | "face_base" | null;
  coveragePct?: number | null;
  tryOnEnabled?: boolean;
}

export interface BeautyTrustDoc {
  id: string;
  docType: string;
  title: string;
  verifiedAt: string | null;
  validUntil: string | null;
}

export interface BeautyTrustData {
  authorisedSeller: boolean;
  importLicenceOnFile: boolean;
  batchChecked: boolean;
  documentCount: number;
  documents: BeautyTrustDoc[];
  reviewCount: number;
  recentReviews: Array<{ suitedResult: string; note: string; createdAt: string }>;
}

export interface BeautyBatchInfo {
  sellableBatchCount: number;
  earliestExpiry: string | null;
  earliestBatchNo: string | null;
  paoMonths: number | null;
  minShelfLifeDays: number;
  sealChecked: boolean;
  lastQcCheck: { checkedAt: string; checkedBy: string; sealOk: boolean } | null;
}

export interface BeautyProductSkuItem {
  skuId?: string;
  skuCode: string;
  variantKey: string;
  skuName?: string;
  priceRupees: number;
  mrpRupees: number;
  inStock: boolean;
  available: number;
  beauty: BeautySkuData | null;
}

export interface SampleCreditItem {
  id: string;
  sampleSkuId: string;
  sampleProductId: string;
  fullProductId: string;
  creditPaise: number;
  status: "active" | "used" | "expired";
  expiresAt: string;
  usedOrderId: string | null;
  createdAt: string;
}

export interface BrandDocumentItem {
  id: string;
  brand: string;
  docType: string;
  title: string;
  validFrom: string;
  validUntil: string | null;
  covers: Record<string, unknown>;
  status: "pending" | "verified" | "expired" | "rejected";
  verifiedBy: string | null;
  verifiedAt: string | null;
  rejectReason: string | null;
}

export function mapProductBeauty(raw: Record<string, unknown> | undefined): BeautyProductData | null {
  if (!raw) return null;
  return {
    beautyType: String(raw.beautyType ?? "other"),
    ingredients: Array.isArray(raw.ingredients) ? raw.ingredients.map(String) : [],
    allergens: Array.isArray(raw.allergens) ? raw.allergens.map(String) : [],
    fragranceFree: typeof raw.fragranceFree === "boolean" ? raw.fragranceFree : null,
    actives: Array.isArray(raw.actives) ? raw.actives.map(String) : [],
    howToUse: String(raw.howToUse ?? ""),
    whoShouldAvoid: raw.whoShouldAvoid ? String(raw.whoShouldAvoid) : null,
    patchTestAdvised: typeof raw.patchTestAdvised === "boolean" ? raw.patchTestAdvised : null,
    claims: Array.isArray(raw.claims)
      ? (raw.claims as BeautyClaim[]).map((c) => ({
          key: String(c.key ?? ""),
          label: String(c.label ?? ""),
          source: c.source === "document" ? "document" : "brand_claim",
          documentId: c.documentId ?? null,
        }))
      : [],
    paoMonths: typeof raw.paoMonths === "number" ? raw.paoMonths : null,
    usesPerPack: typeof raw.usesPerPack === "number" ? raw.usesPerPack : null,
    estimatedDaysPerPack:
      typeof raw.estimatedDaysPerPack === "number" ? raw.estimatedDaysPerPack : null,
    routineStep: raw.routineStep ? String(raw.routineStep) : null,
    routineTime:
      raw.routineTime === "am" || raw.routineTime === "pm" || raw.routineTime === "both"
        ? raw.routineTime
        : null,
    manufacturerName: raw.manufacturerName ? String(raw.manufacturerName) : null,
    manufacturerAddress: raw.manufacturerAddress ? String(raw.manufacturerAddress) : null,
    customerCareEmail: raw.customerCareEmail ? String(raw.customerCareEmail) : null,
    customerCarePhone: raw.customerCarePhone ? String(raw.customerCarePhone) : null,
    contentReviewedAt: raw.contentReviewedAt ? String(raw.contentReviewedAt) : null,
    contentReviewedBy: raw.contentReviewedBy ? String(raw.contentReviewedBy) : null,
  };
}

export function mapSkuBeauty(raw: Record<string, unknown> | undefined): BeautySkuData | null {
  if (!raw) return null;
  return {
    shadeName: raw.shadeName ? String(raw.shadeName) : null,
    shadeHex: raw.shadeHex ? String(raw.shadeHex) : null,
    shadeFamily: raw.shadeFamily ? String(raw.shadeFamily) : null,
    undertone:
      raw.undertone === "cool" ||
      raw.undertone === "warm" ||
      raw.undertone === "neutral" ||
      raw.undertone === "olive"
        ? raw.undertone
        : null,
    finish: raw.finish ? String(raw.finish) : null,
    packSize: typeof raw.packSize === "number" ? raw.packSize : null,
    packUnit:
      raw.packUnit === "ml" || raw.packUnit === "g" || raw.packUnit === "pcs"
        ? raw.packUnit
        : null,
    format:
      raw.format === "mini" || raw.format === "sample" ? raw.format : "full",
    sampleOfSkuId: raw.sampleOfSkuId ? String(raw.sampleOfSkuId) : null,
  };
}

export async function adminUpdateProductBeautyApi(productId: string, payload: BeautyProductData) {
  return apiRequest<BeautyProductData>(
    "PUT",
    `/admin/products/${encodeURIComponent(productId)}/beauty`,
    payload
  );
}

export async function adminUpdateSkuBeautyApi(skuId: string, payload: BeautySkuData) {
  return apiRequest<BeautySkuData>(
    "PUT",
    `/admin/skus/${encodeURIComponent(skuId)}/beauty`,
    payload
  );
}

export async function adminListBrandDocsApi(brand?: string, status?: string) {
  const qs = new URLSearchParams();
  if (brand) qs.set("brand", brand);
  if (status) qs.set("status", status);
  const q = qs.toString();
  return apiRequest<{ documents: BrandDocumentItem[] }>(
    "GET",
    `/admin/brand-documents${q ? `?${q}` : ""}`
  );
}

export async function adminCreateBrandDocApi(payload: {
  brand: string;
  docType: string;
  title: string;
  fileKey: string;
  validFrom: string;
  validUntil?: string | null;
}) {
  return apiRequest<BrandDocumentItem>("POST", "/admin/brand-documents", payload);
}

export async function adminVerifyBrandDocApi(docId: string) {
  return apiRequest<BrandDocumentItem>(
    "POST",
    `/admin/brand-documents/${encodeURIComponent(docId)}/verify`
  );
}

export async function adminRejectBrandDocApi(docId: string, reason: string) {
  return apiRequest<BrandDocumentItem>(
    "POST",
    `/admin/brand-documents/${encodeURIComponent(docId)}/reject`,
    { reason }
  );
}

export async function warehouseRecordBatchQcApi(
  batchId: string,
  payload: {
    sealOk: boolean;
    packagingOk: boolean;
    expiryLabelMatches: boolean;
    note?: string;
    photoKey?: string | null;
  }
) {
  return apiRequest("POST", `/warehouse/batches/${encodeURIComponent(batchId)}/qc-check`, payload);
}

export async function listSampleCreditsApi() {
  return apiRequest<{ credits: SampleCreditItem[] }>("GET", "/me/sample-credits");
}

export async function getAvoidIngredientsApi() {
  return apiRequest<{ ingredients: string[] }>(
    "GET",
    "/me/beauty-profile/avoid-ingredients"
  );
}

export async function updateAvoidIngredientsApi(ingredients: string[]) {
  return apiRequest<{ ingredients: string[] }>(
    "PUT",
    "/me/beauty-profile/avoid-ingredients",
    { ingredients }
  );
}
