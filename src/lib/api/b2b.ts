import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface BusinessAccountDto {
  id: string;
  accountCode: string;
  gstin: string;
  legalName: string;
  tradeName: string | null;
  billingAddress: {
    line1?: string;
    city?: string;
    pincode?: string;
    state?: string;
  };
  stateCode: string;
  contactName: string;
  contactPhone: string;
  docKey: string | null;
  status: "pending" | "approved" | "rejected" | "suspended" | string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
  createdAt: string;
}

export interface QuoteRequestedLine {
  skuId: string;
  skuCode: string;
  name: string;
  qty: number;
  normalUnitPricePaise: number;
  note?: string | null;
}

export interface QuotePricedLine {
  skuId: string;
  skuCode: string;
  name: string;
  qty: number;
  unitPricePaise: number;
  normalUnitPricePaise: number;
}

export interface QuoteEventDto {
  event: string;
  actorType: string;
  actorId: string | null;
  note: string | null;
  at: string;
}

export interface B2bQuoteDto {
  id: string;
  quoteCode: string;
  businessAccountId: string;
  businessName?: string;
  gstinMasked?: string;
  status: "requested" | "priced" | "sent" | "accepted" | "expired" | "cancelled" | string;
  requestedLines: QuoteRequestedLine[];
  preferredDate: string | null;
  deliveryAddressId: string | null;
  customerNote: string | null;
  pricedLines: QuotePricedLine[] | null;
  deliveryFeePaise: number;
  pricedTotalPaise: number | null;
  totalSavingPaise: number;
  staffNote: string | null;
  pricedBy: string | null;
  pricedAt: string | null;
  validUntil: string | null;
  acceptedAt: string | null;
  orderId: string | null;
  createdAt: string;
  events: QuoteEventDto[];
}

const GSTIN_RE = /^(\d{2})([A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])$/;
const MOD36_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function validateGstinClient(raw: string): {
  valid: boolean;
  normalized: string;
  stateCode?: string;
  error?: string;
} {
  const gstin = (raw || "").replace(/\s+/g, "").toUpperCase();
  if (!gstin) {
    return { valid: false, normalized: gstin, error: "Enter your 15-character GSTIN" };
  }
  if (gstin.length !== 15) {
    return { valid: false, normalized: gstin, error: `${gstin.length}/15 characters` };
  }
  const m = GSTIN_RE.exec(gstin);
  if (!m) {
    return { valid: false, normalized: gstin, error: "GSTIN format is invalid" };
  }
  const stateNum = parseInt(m[1], 10);
  if (stateNum < 1 || stateNum > 38) {
    return { valid: false, normalized: gstin, error: "GSTIN state code is invalid (01–38)" };
  }
  let total = 0;
  for (let idx = 0; idx < 14; idx += 1) {
    const val = MOD36_CHARS.indexOf(gstin[idx]);
    const factor = idx % 2 === 0 ? 1 : 2;
    const prod = val * factor;
    total += Math.floor(prod / 36) + (prod % 36);
  }
  const checkIdx = (36 - (total % 36)) % 36;
  if (gstin[14] !== MOD36_CHARS[checkIdx]) {
    return { valid: false, normalized: gstin, error: "GSTIN checksum failed — please double check" };
  }
  return { valid: true, normalized: gstin, stateCode: m[1] };
}

export function getMyBusinessAccountApi(): Promise<
  ApiResult<{ account: BusinessAccountDto | null }>
> {
  return apiRequest<{ account: BusinessAccountDto | null }>("GET", "/me/business-account");
}

export function applyBusinessAccountApi(payload: {
  gstin: string;
  legalName: string;
  tradeName?: string | null;
  billingAddress: {
    line1: string;
    city: string;
    pincode: string;
    state?: string;
  };
  contactName: string;
  contactPhone: string;
  docKey?: string | null;
}): Promise<ApiResult<BusinessAccountDto>> {
  return apiRequest<BusinessAccountDto>("POST", "/me/business-account", payload);
}

export function listMyQuotesApi(): Promise<ApiResult<{ items: B2bQuoteDto[] }>> {
  return apiRequest<{ items: B2bQuoteDto[] }>("GET", "/me/quotes");
}

export function getMyQuoteApi(quoteCode: string): Promise<ApiResult<B2bQuoteDto>> {
  return apiRequest<B2bQuoteDto>("GET", `/me/quotes/${encodeURIComponent(quoteCode)}`);
}

export function requestQuoteApi(payload: {
  lines: Array<{ skuId?: string; skuCode?: string; qty: number; note?: string | null }>;
  preferredDate?: string | null;
  deliveryAddressId?: string | null;
  customerNote?: string | null;
}): Promise<ApiResult<B2bQuoteDto>> {
  return apiRequest<B2bQuoteDto>("POST", "/me/quotes", payload);
}

export function acceptMyQuoteApi(
  quoteCode: string
): Promise<ApiResult<{ sessionCode: string; quoteCode: string }>> {
  return apiRequest<{ sessionCode: string; quoteCode: string }>(
    "POST",
    `/me/quotes/${encodeURIComponent(quoteCode)}/accept`
  );
}

export function declineMyQuoteApi(
  quoteCode: string
): Promise<ApiResult<{ quoteCode: string; status: string }>> {
  return apiRequest<{ quoteCode: string; status: string }>(
    "POST",
    `/me/quotes/${encodeURIComponent(quoteCode)}/decline`
  );
}

export function reorderMyQuoteApi(quoteCode: string): Promise<ApiResult<B2bQuoteDto>> {
  return apiRequest<B2bQuoteDto>(
    "POST",
    `/me/quotes/${encodeURIComponent(quoteCode)}/reorder`
  );
}

// ── Staff API ─────────────────────────────────────────────────────────────────

export function staffListBusinessApplicationsApi(
  status?: string
): Promise<ApiResult<{ items: BusinessAccountDto[] }>> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ items: BusinessAccountDto[] }>("GET", `/b2b/applications${q}`);
}

export function staffApproveBusinessApi(
  accountId: string
): Promise<ApiResult<BusinessAccountDto>> {
  return apiRequest<BusinessAccountDto>(
    "POST",
    `/b2b/applications/${encodeURIComponent(accountId)}/approve`
  );
}

export function staffRejectBusinessApi(
  accountId: string,
  reason: string
): Promise<ApiResult<BusinessAccountDto>> {
  return apiRequest<BusinessAccountDto>(
    "POST",
    `/b2b/applications/${encodeURIComponent(accountId)}/reject`,
    { reason }
  );
}

export function staffSuspendBusinessApi(
  accountId: string,
  reason: string
): Promise<ApiResult<BusinessAccountDto>> {
  return apiRequest<BusinessAccountDto>(
    "POST",
    `/b2b/applications/${encodeURIComponent(accountId)}/suspend`,
    { reason }
  );
}

export function staffListQuotesApi(
  status?: string
): Promise<ApiResult<{ items: B2bQuoteDto[] }>> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ items: B2bQuoteDto[] }>("GET", `/b2b/quotes${q}`);
}

export function staffPriceQuoteApi(
  quoteCode: string,
  payload: {
    pricedLines: Array<{ skuId: string; qty: number; unitPricePaise: number }>;
    deliveryFeePaise: number;
    staffNote?: string | null;
  }
): Promise<ApiResult<B2bQuoteDto>> {
  return apiRequest<B2bQuoteDto>("PUT", `/b2b/quotes/${encodeURIComponent(quoteCode)}/price`, payload);
}

export function staffSendQuoteApi(quoteCode: string): Promise<ApiResult<B2bQuoteDto>> {
  return apiRequest<B2bQuoteDto>(
    "POST",
    `/b2b/quotes/${encodeURIComponent(quoteCode)}/send`
  );
}

export function staffCancelQuoteApi(
  quoteCode: string,
  reason: string
): Promise<ApiResult<{ quoteCode: string; status: string }>> {
  return apiRequest<{ quoteCode: string; status: string }>(
    "POST",
    `/b2b/quotes/${encodeURIComponent(quoteCode)}/cancel`,
    { reason }
  );
}
