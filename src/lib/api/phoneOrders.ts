import { apiRequest, newIdempotencyKey } from "./http";
import type { ApiResult } from "./types";

export interface PublicPhoneOrderInfo {
  enabled: boolean;
  number: string;
  hours: string;
}

export interface MaskedAddress {
  id: string;
  label?: string | null;
  maskedLine: string;
  area: string;
  pincode: string;
  landmark?: string | null;
  isDefault?: boolean;
}

export interface LastOrderSummary {
  orderCode: string;
  placedAt: string;
  itemCount: number;
  items: { name: string; variantLabel?: string | null; qty: number }[];
}

export interface OpenOrderSummary {
  orderCode: string;
  status: string;
  addWindowOpen: boolean;
  addWindowEndsAt?: string | null;
}

export interface DuplicateOrderHint {
  orderCode: string;
  minutesAgo: number;
  similarityPct?: number;
}

export interface PhoneCustomerLookup {
  found: boolean;
  id?: string;
  customerCode?: string;
  firstName?: string;
  name?: string;
  phoneMasked?: string;
  hasEmail?: boolean;
  codTrustLevel?: "trusted" | "new" | "risky" | string;
  addresses?: MaskedAddress[];
  lastOrder?: LastOrderSummary | null;
  openOrder?: OpenOrderSummary | null;
  recentOrderHint?: DuplicateOrderHint | null;
  masked?: boolean;
}

export interface PhoneProductSearchItem {
  productCode: string;
  slug: string;
  name: string;
  department: string;
  image?: string | null;
  skuId: string;
  skuCode: string;
  variantLabel?: string | null;
  pricePaise: number;
  mrpPaise?: number | null;
  stockAvailable: number;
  soldByWeight?: boolean;
  returnPolicyCode?: string | null;
  returnPolicyText?: string | null;
}

export interface PhoneSessionLine {
  skuId: string;
  skuCode?: string;
  productCode?: string;
  name: string;
  variantLabel?: string | null;
  qty: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  stockAvailable?: number;
  returnPolicyCode?: string | null;
  returnPolicyText?: string | null;
  compatStatus?: "compatible" | "not_compatible" | "unknown" | null;
  compatNote?: string | null;
}

export interface PhoneSessionShipment {
  id: string;
  vehicle: "bike" | "van" | string;
  label?: string;
  slotDate?: string | null;
  slotCode?: string | null;
  availableSlots?: { date: string; code: string; label: string; remaining?: number }[];
}

export interface PhoneSessionQuote {
  summary?: {
    itemsTotalPaise?: number;
    discountPaise?: number;
    offerDiscountPaise?: number;
    deliveryFeePaise?: number;
    totalPaise?: number;
  };
  itemsTotalPaise?: number;
  subtotalPaise?: number;
  discountPaise?: number;
  offerDiscountPaise?: number;
  offerLabel?: string | null;
  bestOffer?: { title?: string | null } | null;
  deliveryFeePaise?: number;
  deliveryPaise?: number;
  totalPaise?: number;
  lines?: {
    skuId?: string;
    skuCode?: string;
    unitPricePaise?: number;
    unitFinalPricePaise?: number;
    lineTotalPaise?: number;
  }[];
  changes?: string[];
  shipments?: PhoneSessionShipment[];
}

export interface PhoneOrderSession {
  sessionCode: string;
  customerId: string;
  status: string;
  items: PhoneSessionLine[];
  addressId?: string | null;
  slotDate?: string | null;
  slotCode?: string | null;
  paymentMethod?: "cod" | "payment_link" | string | null;
  substitutionPref?: string | null;
  returnRulesAckLines?: string[];
  returnRules?: Array<{ lineId: string; name: string | null; summary: string; type: string }>;
  ackRequired?: boolean;
  ackLines?: Array<{ lineId: string; name: string | null; summary: string; type: string }>;
  returnRulesAcked?: boolean;
  compat?: Record<
    string,
    { status: "compatible" | "not_compatible" | "unknown" | "no_device"; note: string | null }
  >;
  compatAckSkus?: string[];
  verbalNotes?: Record<string, unknown>;
  quote?: PhoneSessionQuote | null;
  quoteVersion: number;
  duplicateWarning?: DuplicateOrderHint | null;
  codGate?: {
    allowed: boolean;
    requiresAdvance?: boolean;
    advancePaise?: number;
    remainderPaise?: number;
    reason?: string | null;
  } | null;
  orderCode?: string | null;
  holdExpiresAt?: string | null;
  smsConfigured?: boolean;
  customerHasEmail?: boolean;
}

export interface SendPhoneOtpResponse {
  sentTo: string;
  channels: string[];
  expiresAt: string;
  resendAfter: number;
  quoteVersion: number;
}

export interface PaymentLinkSummary {
  linkCode: string;
  payPath: string;
  token?: string;
  amountPaise: number;
  purpose: "full" | "cod_advance" | string;
  expiresAt: string;
  status?: string;
  sentVia?: string[];
}

export interface VerifyPhoneOtpResponse {
  orderCode: string;
  status: string;
  paymentLink?: PaymentLinkSummary | null;
}

export interface MyPhoneOrderItem {
  orderCode: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  totalPaise: number;
  customerFirstName?: string | null;
  phoneMasked?: string | null;
  itemCount: number;
  createdAt: string;
  editWindowEndsAt?: string | null;
  canCancel?: boolean;
  canResendLink?: boolean;
  canSwitchToCod?: boolean;
  paymentLink?: PaymentLinkSummary | null;
}

export interface PublicPayLinkInfo {
  linkCode: string;
  orderCode: string;
  customerFirstName?: string | null;
  itemCount: number;
  amountPaise: number;
  purpose: string;
  status: "active" | "paid" | "expired" | "cancelled" | string;
  expiresAt: string;
  paidAt?: string | null;
}

export interface PublicPayStartResponse {
  gatewayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mock?: boolean;
}

export interface AdminPhoneOrderRow {
  orderCode: string;
  assistantName: string;
  assistantId?: string;
  customerFirstName?: string | null;
  phoneMasked?: string | null;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalPaise: number;
  createdAt: string;
  duplicateFlagged?: boolean;
}

export interface AdminPhoneOrdersReport {
  totalOrders: number;
  confirmedOrders: number;
  expiredDrafts: number;
  otpFailures: number;
  duplicatesFlagged: number;
  cancellations: number;
  paymentLinkConversionPct: number;
  byAssistant: {
    staffId: string;
    name: string;
    ordersCount: number;
    confirmedCount: number;
    cancelledCount: number;
    totalPaise: number;
  }[];
}

export function getPublicPhoneOrderInfoApi(): Promise<ApiResult<PublicPhoneOrderInfo>> {
  return apiRequest("GET", "/phone-orders/public-info");
}

export function lookupPhoneCustomerApi(phone: string): Promise<ApiResult<PhoneCustomerLookup>> {
  return apiRequest("POST", "/phone-orders/customers/lookup", { phone });
}

export function createPhoneCustomerApi(payload: {
  phone: string;
  name: string;
  email?: string;
  address: {
    line1: string;
    line2?: string;
    landmark?: string;
    area: string;
    pincode: string;
    label?: string;
  };
}): Promise<ApiResult<PhoneCustomerLookup>> {
  return apiRequest("POST", "/phone-orders/customers", payload);
}

export function revealPhoneCustomerApi(
  customerId: string,
  field: "phone" | "email" | "address" | "all",
  reason: string
): Promise<ApiResult<{ field: string; value: unknown }>> {
  return apiRequest("POST", `/phone-orders/customers/${encodeURIComponent(customerId)}/reveal`, {
    field,
    reason,
  });
}

export function searchPhoneProductsApi(
  q: string
): Promise<ApiResult<{ items: PhoneProductSearchItem[] }>> {
  return apiRequest("GET", `/phone-orders/products/search?q=${encodeURIComponent(q)}`);
}

export function createPhoneSessionApi(customerId: string): Promise<ApiResult<PhoneOrderSession>> {
  return apiRequest("POST", "/phone-orders/sessions", { customerId });
}

export function sameAsLastPhoneSessionApi(code: string): Promise<ApiResult<PhoneOrderSession>> {
  return apiRequest("POST", `/phone-orders/sessions/${encodeURIComponent(code)}/same-as-last`, {});
}

export function patchPhoneSessionApi(
  code: string,
  payload: {
    items?: { skuCode: string; qty: number }[];
    addressId?: string;
    slotDate?: string;
    slotCode?: string;
    paymentMethod?: string;
    substitutionPref?: string;
    returnRulesAckLines?: string[];
    compatAckSkus?: string[];
    verbalNotes?: Record<string, unknown>;
  }
): Promise<ApiResult<PhoneOrderSession>> {
  return apiRequest("PATCH", `/phone-orders/sessions/${encodeURIComponent(code)}`, payload);
}

export function sendPhoneOrderOtpApi(code: string): Promise<ApiResult<SendPhoneOtpResponse>> {
  return apiRequest(
    "POST",
    `/phone-orders/sessions/${encodeURIComponent(code)}/send-otp`,
    {},
    { "Idempotency-Key": newIdempotencyKey() }
  );
}

export function verifyPhoneOrderOtpApi(
  code: string,
  otp: string,
  quoteVersion: number
): Promise<ApiResult<VerifyPhoneOtpResponse>> {
  return apiRequest("POST", `/phone-orders/sessions/${encodeURIComponent(code)}/verify-otp`, {
    otp,
    quoteVersion,
  });
}

export function listMyPhoneOrdersApi(
  status?: string
): Promise<ApiResult<{ items: MyPhoneOrderItem[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest("GET", `/phone-orders/mine${qs}`);
}

export function getMyPhoneOrderApi(orderCode: string): Promise<ApiResult<MyPhoneOrderItem>> {
  return apiRequest("GET", `/phone-orders/${encodeURIComponent(orderCode)}`);
}

export function resendPhonePaymentLinkApi(
  orderCode: string
): Promise<ApiResult<{ paymentLink: PaymentLinkSummary }>> {
  return apiRequest("POST", `/phone-orders/${encodeURIComponent(orderCode)}/payment-link/resend`, {});
}

export function switchPhoneOrderToCodApi(
  orderCode: string
): Promise<ApiResult<{ orderCode: string; paymentMethod: string; status: string }>> {
  return apiRequest("POST", `/phone-orders/${encodeURIComponent(orderCode)}/switch-to-cod`, {});
}

export function cancelPhoneOrderApi(
  orderCode: string,
  reason: string
): Promise<ApiResult<{ orderCode: string; status: string }>> {
  return apiRequest("POST", `/phone-orders/${encodeURIComponent(orderCode)}/cancel`, { reason });
}

export function getPublicPayLinkApi(token: string): Promise<ApiResult<PublicPayLinkInfo>> {
  return apiRequest("GET", `/pay/${encodeURIComponent(token)}`);
}

export function startPublicPayLinkApi(token: string): Promise<ApiResult<PublicPayStartResponse>> {
  return apiRequest("POST", `/pay/${encodeURIComponent(token)}/start`, {});
}

export function verifyPublicPayLinkApi(
  token: string,
  payload: { gatewayOrderId: string; gatewayPaymentId: string; signature: string }
): Promise<ApiResult<{ orderCode: string; status: string; paidAt?: string }>> {
  return apiRequest("POST", `/pay/${encodeURIComponent(token)}/verify`, payload);
}

export function listAdminPhoneOrdersApi(params?: {
  assistant?: string;
  from?: string;
  to?: string;
  status?: string;
}): Promise<ApiResult<{ items: AdminPhoneOrderRow[] }>> {
  const sp = new URLSearchParams();
  if (params?.assistant) sp.set("assistant", params.assistant);
  if (params?.from) sp.set("from", params.from);
  if (params?.to) sp.set("to", params.to);
  if (params?.status) sp.set("status", params.status);
  const qs = sp.toString();
  return apiRequest("GET", `/admin/phone-orders${qs ? `?${qs}` : ""}`);
}

export function getAdminPhoneOrdersReportApi(params?: {
  from?: string;
  to?: string;
}): Promise<ApiResult<AdminPhoneOrdersReport>> {
  const sp = new URLSearchParams();
  if (params?.from) sp.set("from", params.from);
  if (params?.to) sp.set("to", params.to);
  const qs = sp.toString();
  return apiRequest("GET", `/admin/phone-orders/report${qs ? `?${qs}` : ""}`);
}
