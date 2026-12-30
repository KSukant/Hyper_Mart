import { create } from "zustand";
import { apiRequest, uploadImageApi } from "@/lib/api/http";
import type { ApiResult } from "@/lib/api/types";

export type SkinType = "oily" | "dry" | "combination" | "normal" | "sensitive";
export type BeautyConcern = "acne" | "pigmentation" | "dullness" | "ageing" | "dryness";
export type HairType = "straight" | "wavy" | "curly" | "coily";
export type ScalpType = "oily" | "dry" | "normal";
export type Undertone = "warm" | "cool" | "neutral";
export type FitPreference = "snug" | "regular" | "relaxed";
export type DeviceUse = "study" | "office" | "gaming" | "editing" | "streaming" | "calls";
export type BudgetBand = "under_30k" | "30k_60k" | "60k_1l" | "above_1l";

export interface MeProfileData {
  fit: {
    height_cm?: number;
    weight_kg?: number;
    usual_sizes?: { tops?: string; bottoms?: string; footwear?: string };
    fit_preference?: FitPreference;
  };
  beauty: {
    skin_type?: SkinType;
    concerns?: BeautyConcern[];
    hair_type?: HairType;
    scalp?: ScalpType;
    my_shade?: { family?: string; undertone?: Undertone };
  };
  device_use: {
    uses?: DeviceUse[];
    hours_per_day?: number;
    budget_band?: BudgetBand;
  };
  strengthPct: number;
  updatedAt: string | null;
}

export interface PendingFeedbackItem {
  orderItemId: string;
  orderCode: string;
  productId: string;
  slug: string;
  name: string;
  variantLabel: string;
  domain: "food" | "fashion" | "beauty" | "electronics";
  imageUrl: string | null;
  deliveredAt: string;
}

export interface ProductInsightsData {
  slug: string;
  domain: "food" | "fashion" | "beauty" | "electronics";
  n: number;
  enoughData: boolean;
  summary: Record<string, unknown>;
  segments: Record<string, unknown>;
}

interface MeProfileState {
  profile: MeProfileData | null;
  loading: boolean;
  loaded: boolean;
  fetchProfile: () => Promise<MeProfileData | null>;
  saveProfile: (patch: {
    fit?: MeProfileData["fit"];
    beauty?: MeProfileData["beauty"];
    device_use?: MeProfileData["device_use"];
  }) => Promise<ApiResult<MeProfileData>>;
  reset: () => void;
}

export const useMeProfileStore = create<MeProfileState>((set, get) => ({
  profile: null,
  loading: false,
  loaded: false,
  fetchProfile: async () => {
    if (get().loading) return get().profile;
    set({ loading: true });
    const res = await apiRequest<MeProfileData>("GET", "/me/profile");
    if (res.ok) {
      set({ profile: res.data, loading: false, loaded: true });
      return res.data;
    }
    set({ loading: false, loaded: true });
    return null;
  },
  saveProfile: async (patch) => {
    const prev = get().profile;
    const res = await apiRequest<MeProfileData>("PUT", "/me/profile", patch);
    if (res.ok) {
      set({ profile: res.data, loaded: true });
    } else if (prev) {
      set({ profile: prev });
    }
    return res;
  },
  reset: () => set({ profile: null, loading: false, loaded: false }),
}));

export async function getPendingFeedbackApi(orderCode?: string) {
  const qs = orderCode ? `?order=${encodeURIComponent(orderCode)}` : "";
  return apiRequest<{ items: PendingFeedbackItem[]; helpedCount: number }>(
    "GET",
    `/me/feedback/pending${qs}`
  );
}

export async function submitFeedbackBatchApi(
  items: Array<{ orderItemId: string; tags: Record<string, unknown>; photoKey?: string | null }>
) {
  return apiRequest<{ saved: number; helpedCount: number }>("POST", "/me/feedback", { items });
}

export async function uploadFeedbackPhotoApi(file: File) {
  return uploadImageApi("feedback-photo", file);
}

export async function getProductInsightsApi(slug: string) {
  return apiRequest<ProductInsightsData>("GET", `/products/${encodeURIComponent(slug)}/insights`);
}

// ---------------------------------------------------------------------------
// Part 1: Makers, Product Media & Product Q&A
// ---------------------------------------------------------------------------

export interface MakerItem {
  id: string;
  code: string;
  name: string;
  location: string;
  story: string;
  foundedYear: number | null;
  photoKey: string | null;
  photoUrl: string | null;
  certs: string[];
  active: boolean;
}

export interface ProductMediaItem {
  id: string;
  kind: "image" | "video";
  objectKey: string;
  url: string;
  posterKey: string | null;
  posterUrl: string | null;
  caption: string | null;
  sortOrder: number;
}

export interface ProductQuestionItem {
  id: string;
  question: string;
  answer: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  isPublic: boolean;
  helpfulCount: number;
  createdAt: string;
}

export async function listMakersApi(includeInactive = false) {
  return apiRequest<{ items: MakerItem[] }>(
    "GET",
    `/makers${includeInactive ? "?includeInactive=true" : ""}`
  );
}

export async function createMakerApi(payload: {
  code: string;
  name: string;
  location: string;
  story: string;
  foundedYear?: number | null;
  certs?: string[];
  active?: boolean;
}) {
  return apiRequest<MakerItem>("POST", "/admin/makers", payload);
}

export async function updateMakerApi(
  id: string,
  payload: Partial<{
    name: string;
    location: string;
    story: string;
    foundedYear: number | null;
    certs: string[];
    active: boolean;
  }>
) {
  return apiRequest<MakerItem>("PATCH", `/admin/makers/${encodeURIComponent(id)}`, payload);
}

export async function deleteMakerApi(id: string) {
  return apiRequest<{ deleted: boolean; id: string }>(
    "DELETE",
    `/admin/makers/${encodeURIComponent(id)}`
  );
}

export async function getProductMediaApi(slug: string) {
  return apiRequest<{ media: ProductMediaItem[]; maker: MakerItem | null }>(
    "GET",
    `/products/${encodeURIComponent(slug)}/media`
  );
}

export async function addProductMediaApi(
  slug: string,
  payload: { kind: "image" | "video"; objectKey: string; caption?: string; sortOrder?: number }
) {
  return apiRequest<ProductMediaItem>(
    "POST",
    `/admin/products/${encodeURIComponent(slug)}/media`,
    payload
  );
}

export async function deleteProductMediaApi(slug: string, mediaId: string) {
  return apiRequest<{ deleted: boolean; id: string }>(
    "DELETE",
    `/admin/products/${encodeURIComponent(slug)}/media/${encodeURIComponent(mediaId)}`
  );
}

export async function assignProductMakerApi(slug: string, makerId: string | null) {
  return apiRequest<{ slug: string; makerId: string | null }>(
    "PATCH",
    `/admin/products/${encodeURIComponent(slug)}/maker`,
    { makerId }
  );
}

export async function uploadProductVideoApi(file: File): Promise<
  ApiResult<{ objectKey: string; url: string; contentType: string }>
> {
  const form = new FormData();
  form.append("file", file);
  try {
    const csrfCookie = document.cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("hm_csrf="));
    const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice("hm_csrf=".length)) : "";
    const res = await fetch("/api/v1/uploads/product-video", {
      method: "POST",
      credentials: "include",
      headers: csrf ? { "X-CSRF-Token": csrf } : {},
      body: form,
    });
    const json = await res.json();
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        error: {
          code: json?.error?.code || "UPLOAD_FAILED",
          message: json?.error?.message || "Video upload failed",
          status: res.status,
        },
      };
    }
    return { ok: true, data: json.data ?? json };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Upload failed",
      },
    };
  }
}

export async function listProductQuestionsApi(slug: string, q?: string) {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return apiRequest<{ items: ProductQuestionItem[] }>(
    "GET",
    `/products/${encodeURIComponent(slug)}/questions${qs}`
  );
}

export async function askProductQuestionApi(slug: string, question: string) {
  return apiRequest<ProductQuestionItem>(
    "POST",
    `/products/${encodeURIComponent(slug)}/questions`,
    { question }
  );
}

export async function markQuestionHelpfulApi(slug: string, questionId: string) {
  return apiRequest<ProductQuestionItem>(
    "POST",
    `/products/${encodeURIComponent(slug)}/questions/${encodeURIComponent(questionId)}/helpful`
  );
}

export async function answerProductQuestionApi(
  questionId: string,
  answer: string,
  isPublic = true
) {
  return apiRequest<ProductQuestionItem>(
    "PATCH",
    `/admin/questions/${encodeURIComponent(questionId)}/answer`,
    { answer, isPublic }
  );
}

export async function publishSupportQaApi(
  caseCode: string,
  payload: { productSlug: string; question: string; answer: string }
) {
  return apiRequest<ProductQuestionItem>(
    "POST",
    `/support/cases/${encodeURIComponent(caseCode)}/publish-qa`,
    payload
  );
}

// ---------------------------------------------------------------------------
// Part 3: Fashion Fit Twin & Quality Flags
// ---------------------------------------------------------------------------

export interface FitTwinData {
  slug: string;
  hasProfile: boolean;
  recommendedSize: string | null;
  reason: string;
  confidence: string;
  peerCount: number;
}

export interface QualityFlagItem {
  productCode: string;
  slug: string;
  name: string;
  n: number;
  fitComplaintFlag: boolean;
  colourComplaintFlag: boolean;
}

export async function getFitTwinApi(slug: string) {
  return apiRequest<FitTwinData>("GET", `/me/fit-twin/${encodeURIComponent(slug)}`);
}

export async function getAdminQualityFlagsApi() {
  return apiRequest<{ items: QualityFlagItem[] }>("GET", "/admin/catalogue/quality-flags");
}

// ---------------------------------------------------------------------------
// Part 4: Electronics "Made for your day"
// ---------------------------------------------------------------------------

export interface UseCaseRuleItem {
  id: string;
  useCase: string;
  label: string;
  minRamGb: number | null;
  minBatteryHours: number | null;
  requiresDedicatedGpu: boolean;
  minRefreshHz: number | null;
  notes: string;
}

export interface ElectronicsFitItem {
  slug: string;
  verdict: "great" | "ok" | "not_ideal" | "unknown";
  score: number;
  reasons: string[];
}

export async function listUseCaseRulesApi() {
  return apiRequest<{ items: UseCaseRuleItem[] }>("GET", "/electronics/use-case-rules");
}

export async function updateUseCaseRuleApi(
  useCase: string,
  payload: Omit<UseCaseRuleItem, "id" | "useCase">
) {
  return apiRequest<UseCaseRuleItem>(
    "PUT",
    `/admin/electronics/use-case-rules/${encodeURIComponent(useCase)}`,
    payload
  );
}

export async function evaluateElectronicsFitApi(slugs: string[], uses: string[]) {
  return apiRequest<{ items: ElectronicsFitItem[] }>("POST", "/electronics/fit", { slugs, uses });
}

// ---------------------------------------------------------------------------
// Part 5: True Cost Meter
// ---------------------------------------------------------------------------

export interface ProductOwnershipData {
  slug: string;
  years: number;
  hoursPerDay: number;
  ratePaisePerKwh: number;
  watts: number;
  purchasePaise: number;
  electricityPerYearPaise: number;
  consumablesPerYearPaise: number;
  totalOwnershipPaise: number;
  perDayPaise: number;
  usesPerPack: number | null;
  perUsePaise: number | null;
}

export async function getProductOwnershipApi(slug: string, years = 3, hours = 4) {
  return apiRequest<ProductOwnershipData>(
    "GET",
    `/products/${encodeURIComponent(slug)}/ownership?years=${years}&hours=${hours}`
  );
}

// ---------------------------------------------------------------------------
// Part 6: Beauty Routine Builder
// ---------------------------------------------------------------------------

export interface RoutineStepItem {
  slot: string;
  productSlug: string;
  productName: string;
  activeIngredients: string[];
  openedAt?: string | null;
  estDays: number;
  daysRemaining?: number | null;
  remind?: boolean;
  autoAddToCart?: boolean;
}

export interface RoutineClashWarning {
  period: string;
  ingredients: string;
  severity?: string;
  source?: string;
  message: string;
}

export interface RoutineData {
  amSteps: RoutineStepItem[];
  pmSteps: RoutineStepItem[];
  autoOrder: boolean;
  clashes: RoutineClashWarning[];
  lowStock: Array<RoutineStepItem & { period: string }>;
  updatedAt: string | null;
}

export async function getMyRoutineApi() {
  return apiRequest<RoutineData>("GET", "/me/routine");
}

export async function saveMyRoutineApi(payload: {
  amSteps: RoutineStepItem[];
  pmSteps: RoutineStepItem[];
  autoOrder: boolean;
}) {
  return apiRequest<RoutineData>("PUT", "/me/routine", payload);
}

export async function addRoutineItemApi(payload: {
  productSlug: string;
  period: "AM" | "PM" | "BOTH";
  remind?: boolean;
  autoAddToCart?: boolean;
}) {
  return apiRequest<RoutineData>("POST", "/me/routine/items", payload);
}

export async function checkRoutineCartClashesApi(slugs: string[]) {
  return apiRequest<{ warnings: RoutineClashWarning[] }>("POST", "/me/routine/check-cart", {
    slugs,
  });
}

// ---------------------------------------------------------------------------
// Part 7: Freshness Promise (Produce)
// ---------------------------------------------------------------------------

export interface FreshnessPackedItem {
  itemId: string;
  name: string;
  packedGrade: "A" | "B" | "C" | null;
  packedRipeness: string | null;
  packedAt: string | null;
  gradePhotoUrl: string | null;
}

export async function uploadGradePhotoApi(file: File): Promise<
  ApiResult<{ objectKey: string; thumbKey: string; url: string; thumbUrl: string }>
> {
  const form = new FormData();
  form.append("file", file);
  try {
    const csrfCookie = document.cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("hm_csrf="));
    const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice("hm_csrf=".length)) : "";
    const res = await fetch("/api/v1/uploads/grade-photo", {
      method: "POST",
      credentials: "include",
      headers: csrf ? { "X-CSRF-Token": csrf } : {},
      body: form,
    });
    const json = await res.json();
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        error: {
          code: json?.error?.code || "UPLOAD_FAILED",
          message: json?.error?.message || "Grade photo upload failed",
          status: res.status,
        },
      };
    }
    return { ok: true, data: json.data ?? json };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Upload failed",
      },
    };
  }
}

export async function saveItemGradePhotoApi(
  orderCode: string,
  itemId: string,
  payload: { photoKey: string; packedGrade: "A" | "B" | "C"; packedRipeness?: string }
) {
  return apiRequest<FreshnessPackedItem>(
    "POST",
    `/fulfilment/orders/${encodeURIComponent(orderCode)}/items/${encodeURIComponent(itemId)}/grade-photo`,
    payload
  );
}

export async function getOrderFreshnessApi(orderCode: string) {
  return apiRequest<{ items: FreshnessPackedItem[] }>(
    "GET",
    `/me/orders/${encodeURIComponent(orderCode)}/freshness`
  );
}

export async function submitFreshnessClaimApi(
  orderCode: string,
  itemId: string,
  payload: { reason: string; photoKey?: string | null }
) {
  return apiRequest<{ caseCode: string; status: string; itemId: string }>(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/items/${encodeURIComponent(itemId)}/freshness-claim`,
    payload
  );
}

// ---------------------------------------------------------------------------
// Part 8: Rider Arrival Handshake, Guard Pass & Map Pin
// ---------------------------------------------------------------------------

export interface GuardPassData {
  token: string;
  orderCode: string;
  riderName: string;
  arrivedAt: string | null;
  customerResponse: string | null;
  expiresAt: string | null;
}

export interface PublicGuardPassData {
  valid: boolean;
  orderCode: string;
  riderName: string;
  riderId: string;
  expiresAt: string | null;
}

export async function markRiderArrivedApi(orderCode: string, note?: string) {
  return apiRequest<{
    orderCode: string;
    arrivedAt: string;
    arrivalNote: string | null;
    guardPassToken: string;
  }>("POST", `/delivery/${encodeURIComponent(orderCode)}/arrived`, { note });
}

export async function respondToArrivalApi(
  orderCode: string,
  response: "coming_down" | "leave_at_guard" | "call_me",
  note?: string
) {
  return apiRequest<{ orderCode: string; customerResponse: string; customerNote: string | null }>(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/arrival-response`,
    { response, note }
  );
}

export async function getGuardPassApi(orderCode: string) {
  return apiRequest<GuardPassData>(
    "GET",
    `/me/orders/${encodeURIComponent(orderCode)}/guard-pass`
  );
}

export async function getPublicGuardPassApi(token: string) {
  return apiRequest<PublicGuardPassData>("GET", `/pass/${encodeURIComponent(token)}`);
}

export async function updateAddressPinApi(addressId: string, lat: number, lng: number) {
  return apiRequest<{ addressId: string; lat: number; lng: number }>(
    "PUT",
    `/me/addresses/${encodeURIComponent(addressId)}/pin`,
    { lat, lng }
  );
}

// ---------------------------------------------------------------------------
// Part 9: Smart Slot Nudge & COD to UPI
// ---------------------------------------------------------------------------

export async function slotActionApi(
  orderCode: string,
  payload: { action: "confirm" | "reschedule"; newSlotDate?: string; newSlotCode?: string }
) {
  return apiRequest<{
    orderCode: string;
    slotDate: string;
    slotCode: string;
    slotConfirmation: string;
    slotConfirmedAt: string | null;
  }>("POST", `/me/orders/${encodeURIComponent(orderCode)}/slot-action`, payload);
}

export async function payCodOnlineApi(orderCode: string) {
  return apiRequest<{
    orderCode: string;
    paymentCode: string;
    providerOrderId: string;
    amountPaise: number;
    mode: string;
  }>("POST", `/me/orders/${encodeURIComponent(orderCode)}/pay-online`);
}

// ---------------------------------------------------------------------------
// Part 10: Heavy Load Card & Partner Earnings
// ---------------------------------------------------------------------------

export interface AssignmentLoadData {
  orderCode: string;
  weightKg: number;
  itemCount: number;
  isHeavy: boolean;
  heavyBonusPaise: number;
  badge: string;
  status: string;
}

export interface PartnerEarningsData {
  totalEarnedPaise: number;
  heavyBonusTotalPaise: number;
  deliveriesCount: number;
  items: Array<{
    id: string;
    orderCode: string;
    baseFeePaise: number;
    heavyBonusPaise: number;
    totalPaise: number;
    status: string;
    createdAt: string;
  }>;
}

export async function getAssignmentLoadApi(orderCode: string) {
  return apiRequest<AssignmentLoadData>(
    "GET",
    `/delivery/assignments/${encodeURIComponent(orderCode)}/load`
  );
}

export async function respondAssignmentLoadApi(
  orderCode: string,
  accept: boolean,
  reason?: string
) {
  return apiRequest<{
    orderCode: string;
    status: string;
    heavyBonusPaise: number;
    declineReason: string | null;
  }>("POST", `/delivery/assignments/${encodeURIComponent(orderCode)}/load-decision`, {
    accept,
    reason,
  });
}

export async function getPartnerEarningsApi() {
  return apiRequest<PartnerEarningsData>("GET", "/delivery/partner/earnings");
}
