import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface SmartDefaultAddress {
  id: string;
  addressCode: string;
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  area: string;
  city: string;
  pincode: string;
  floorNumber?: number | null;
  hasLift?: boolean | null;
  serviceable: boolean;
  codAvailable: boolean;
}

export interface SmartSlot {
  date: string;
  slotCode: string;
  label: string;
  from: string;
  to: string;
}

export interface SmartDefaults {
  defaultAddress: SmartDefaultAddress | null;
  fastestSlot: SmartSlot | null;
  lastSlotCode: string | null;
  lastPaymentMethod: "upi" | "card" | "netbanking" | "wallet" | "cod" | "bank_transfer" | null;
  availableCreditsPaise: number;
  expressEligible: boolean;
  expressBlockReason: string | null;
}

export interface CheckoutQuoteOffer {
  code: string;
  title: string;
  description: string;
  eligible: boolean;
  savingPaise: number;
  potentialSavingPaise: number;
  reason: string | null;
}

export interface CheckoutQuoteLine {
  skuId: string;
  skuCode: string;
  productCode: string;
  productName: string;
  name?: string;
  department: string;
  qty: number;
  weightGrams?: number | null;
  soldByWeight: boolean;
  unitMrpPaise: number;
  unitPricePaise: number;
  unitFinalPricePaise: number;
  lineMrpPaise: number;
  lineTotalPaise: number;
  discountPaise: number;
}

export interface CheckoutQuoteSummary {
  itemsTotalPaise: number;
  mrpTotalPaise: number;
  discountPaise: number;
  memberSavingPaise: number;
  deliveryFeePaise: number;
  coldChainFeePaise: number;
  heavyFeePaise: number;
  codFeePaise: number;
  giftWrapFeePaise: number;
  installationFeePaise: number;
  taxInclusivePaise: number;
  offerDiscountPaise: number;
  creditsAppliedPaise: number;
  exchangeCreditPaise?: number;
  walletAvailablePaise: number;
  totalPaise: number;
  freeDeliveryThresholdPaise: number;
  freeDeliveryGapPaise: number;
  belowMinimumPaise: number;
}

export interface CheckoutShipmentPlanSlot {
  shipmentCode?: string;
  vehicleType: "bike" | "van";
  label?: string;
  skus: string[];
  handlingTags?: string[];
  slotDate?: string | null;
  slotCode?: string | null;
}

export interface CheckoutQuote {
  cityCode: string;
  warehouseCode: string;
  lines: CheckoutQuoteLine[];
  codEligible?: boolean;
  codBlockedReason?: string | null;
  bankTransferAllowed?: boolean;
  bankTransferReason?: string | null;
  shipmentPlan?: {
    splitRequired: boolean;
    shipments: CheckoutShipmentPlanSlot[];
    singleDeliveryFeePaise?: number;
  };
  summary: CheckoutQuoteSummary;
  appliedOfferCode: string | null;
  bestOffer: CheckoutQuoteOffer | null;
  otherOffers: CheckoutQuoteOffer[];
  changes: string[];
}

export interface CheckoutSessionItem {
  skuId: string;
  skuCode: string;
  productId: string;
  productCode: string;
  slug: string;
  name: string;
  department: string;
  soldByWeight: boolean;
  qty: number;
  weightGrams?: number | null;
  ripeness?: string | null;
  variantLabel?: string | null;
  handling: string[];
}

export interface CheckoutStockIssue {
  skuCode: string;
  name: string;
  requested: number;
  available: number;
  soldOut: boolean;
}

export interface CheckoutSessionData {
  sessionCode: string;
  source: "buy_now" | "cart";
  status: "open" | "payment_pending" | "paid" | "failed" | "expired" | "converted";
  orderCode: string | null;
  items: CheckoutSessionItem[];
  addressId: string | null;
  address: {
    id: string;
    label: string;
    recipientName: string;
    phone: string;
    line1: string;
    area: string;
    city: string;
    pincode: string;
    floorNumber?: number | null;
    hasLift?: boolean | null;
    gateNote?: string | null;
  } | null;
  slotDate: string | null;
  slotCode: string | null;
  paymentMethod: "upi" | "card" | "netbanking" | "wallet" | "cod" | "bank_transfer" | null;
  paymentSubmethod: string | null;
  appliedOfferCode: string | null;
  manualOfferChoice: boolean;
  creditsAppliedPaise: number;
  exchangeQuoteCode?: string | null;
  shipmentSlots?: Array<{ vehicleType: string; slotDate: string; slotCode: string }> | null;
  giftWrap: boolean;
  giftName: string | null;
  giftMessage: string | null;
  giftHidePrice: boolean;
  installationSlot: string | null;
  substitutionPref:
    | "substitute_similar"
    | "call_me"
    | "cancel_item"
    | "remove_refund"
    | "best_match";
  substitutionPrefs?: Record<string, string>;
  notes: string | null;
  quote: CheckoutQuote;
  quoteVersion: number;
  changes: string[];
  holdExpiresAt: string | null;
  holdExtended: boolean;
  stockIssues: CheckoutStockIssue[];
  returnRules?: Array<{ lineId: string; name: string | null; summary: string; type: string }>;
  ackRequired?: boolean;
  ackLines?: Array<{ lineId: string; name: string | null; summary: string; type: string }>;
  returnRulesAcked?: boolean;
  compat?: Record<
    string,
    {
      status: "compatible" | "not_compatible" | "unknown" | "no_device";
      note: string | null;
      device: { id: string; label: string } | null;
      ackOtherDevice?: boolean;
    }
  >;
  compatAckRequired?: boolean;
}

export interface PaySessionResult {
  sessionCode: string;
  status: string;
  orderCode: string;
  payment: {
    paymentCode: string;
    method: string;
    status: string;
    keyId: string;
    gatewayOrderId: string;
    amountPaise: number;
    currency: string;
    orderCode: string;
    reservationExpiresAt: string | null;
    prefill: { name: string; contact: string };
  } | null;
}

let cachedSmartDefaults: { at: number; data: SmartDefaults } | null = null;
let inflightSmartDefaults: Promise<ApiResult<SmartDefaults>> | null = null;

export function prefetchSmartDefaults(): void {
  if (cachedSmartDefaults && Date.now() - cachedSmartDefaults.at < 15_000) return;
  if (!inflightSmartDefaults) {
    inflightSmartDefaults = getSmartDefaultsApi().finally(() => {
      inflightSmartDefaults = null;
    });
  }
}

export async function getSmartDefaultsApi(force = false): Promise<ApiResult<SmartDefaults>> {
  if (!force && cachedSmartDefaults && Date.now() - cachedSmartDefaults.at < 15_000) {
    return { ok: true, data: cachedSmartDefaults.data };
  }
  const res = await apiRequest<SmartDefaults>("GET", "/checkout/smart-defaults");
  if (res.ok) {
    cachedSmartDefaults = { at: Date.now(), data: res.data };
  }
  return res;
}

export async function createCheckoutSessionApi(payload: {
  source: "buy_now" | "cart";
  items?: Array<{
    skuCode: string;
    qty: number;
    weightGrams?: number | null;
    ripeness?: string | null;
    variantLabel?: string | null;
  }>;
  addressId?: string;
  slotDate?: string;
  slotCode?: string;
  paymentMethod?: "upi" | "card" | "netbanking" | "wallet" | "cod" | "bank_transfer";
}): Promise<ApiResult<CheckoutSessionData>> {
  return apiRequest<CheckoutSessionData>("POST", "/checkout/sessions", payload);
}

export async function getCheckoutSessionApi(
  sessionCode: string
): Promise<ApiResult<CheckoutSessionData>> {
  return apiRequest<CheckoutSessionData>(
    "GET",
    `/checkout/sessions/${encodeURIComponent(sessionCode)}`
  );
}

export async function getLatestOpenSessionApi(): Promise<
  ApiResult<{
    session: {
      sessionCode: string;
      status: string;
      itemCount: number;
      totalPaise: number;
      updatedAt: string;
    } | null;
  }>
> {
  return apiRequest("GET", "/checkout/sessions/latest-open");
}

export async function patchCheckoutSessionApi(
  sessionCode: string,
  patch: Record<string, unknown>
): Promise<ApiResult<CheckoutSessionData>> {
  return apiRequest<CheckoutSessionData>(
    "PATCH",
    `/checkout/sessions/${encodeURIComponent(sessionCode)}`,
    patch
  );
}

export async function payCheckoutSessionApi(
  sessionCode: string,
  payload: {
    expectedQuoteVersion: number;
    paymentMethod?: "upi" | "card" | "netbanking" | "wallet" | "cod" | "bank_transfer";
    paymentSubmethod?: string | null;
    codOtp?: string | null;
  },
  idempotencyKey: string
): Promise<ApiResult<PaySessionResult>> {
  return apiRequest<PaySessionResult>(
    "POST",
    `/checkout/sessions/${encodeURIComponent(sessionCode)}/pay`,
    payload,
    { "Idempotency-Key": idempotencyKey }
  );
}

export async function verifyCheckoutSessionPaymentApi(
  sessionCode: string,
  payload: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }
): Promise<ApiResult<{ sessionCode: string; status: string; orderCode: string }>> {
  return apiRequest("POST", `/checkout/sessions/${encodeURIComponent(sessionCode)}/verify`, payload);
}

export async function getCheckoutSessionStatusApi(sessionCode: string): Promise<
  ApiResult<{
    sessionCode: string;
    status: string;
    orderCode: string | null;
    paymentStatus: string | null;
    holdExpiresAt: string | null;
  }>
> {
  return apiRequest("GET", `/checkout/sessions/${encodeURIComponent(sessionCode)}/status`);
}

export async function markConfirmedViewedApi(sessionCode: string): Promise<void> {
  await apiRequest("POST", `/checkout/sessions/${encodeURIComponent(sessionCode)}/confirmed-viewed`, {});
}

export async function inlineAuthStartApi(payload: {
  channel: "phone" | "email";
  identifier: string;
}): Promise<ApiResult<{ sent: boolean; channel: string; masked: string }>> {
  return apiRequest("POST", "/auth/inline/start", {
    channel: payload.channel,
    ...(payload.channel === "email"
      ? { email: payload.identifier }
      : { phone: payload.identifier }),
  });
}

export async function inlineAuthVerifyApi(payload: {
  channel: "phone" | "email";
  identifier: string;
  code: string;
  source?: "buy_now" | "cart";
  guestItems?: Array<{
    skuCode: string;
    qty: number;
    weightGrams?: number | null;
    ripeness?: string | null;
    variantLabel?: string | null;
  }>;
}): Promise<
  ApiResult<{
    customer: { id: string; customerCode: string; fullName: string; profileCompleted: boolean };
    checkoutSession?: CheckoutSessionData;
  }>
> {
  return apiRequest("POST", "/auth/inline/verify", {
    channel: payload.channel,
    code: payload.code,
    ...(payload.channel === "email"
      ? { email: payload.identifier }
      : { phone: payload.identifier }),
    ...(payload.source ? { source: payload.source } : {}),
    ...(payload.guestItems ? { guestItems: payload.guestItems } : {}),
  });
}

export async function getCheckoutFunnelReportApi(
  fromDate?: string,
  toDate?: string
): Promise<
  ApiResult<{
    steps: Array<{ event: string; count: number; conversionPct: number }>;
    abandonedRemindersSent: number;
    resumedCount: number;
    medianTimeToPaySeconds: number;
  }>
> {
  const params = new URLSearchParams();
  if (fromDate) params.set("fromDate", fromDate);
  if (toDate) params.set("toDate", toDate);
  const qs = params.toString();
  return apiRequest("GET", `/admin/reports/checkout-funnel${qs ? `?${qs}` : ""}`);
}
