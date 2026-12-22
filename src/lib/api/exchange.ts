import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface ExchangeRateCardItem {
  id: string;
  brand: string;
  model: string;
  storage: string;
  baseValuePaise: number;
  minValuePaise: number;
}

export interface ExchangeDeductionItem {
  code: string;
  questionKey: string;
  optionKey: string;
  label: string;
  deductionPct: number;
  deductionPaise: number;
  rejectTradeIn: boolean;
}

export async function fetchExchangeRateCardsApi(): Promise<
  ApiResult<{ rateCards: ExchangeRateCardItem[]; deductions: ExchangeDeductionItem[] }>
> {
  return apiRequest("GET", "/exchange/rate-cards");
}

export async function createExchangeQuoteApi(body: {
  brand: string;
  model: string;
  storage: string;
  imei: string;
  answers: Record<string, string>;
}): Promise<
  ApiResult<{
    quoteCode: string;
    brand: string;
    model: string;
    storage: string;
    imeiLast4: string;
    baseValuePaise: number;
    quotedPaise: number;
    breakdown: Array<{ question: string; label: string; deductionPaise: number }>;
    status: string;
    expiresAt: string;
  }>
> {
  return apiRequest("POST", "/me/exchange/quotes", body);
}

export async function decideExchangeQuoteApi(
  quoteCode: string,
  accept: boolean
): Promise<ApiResult<{ quoteCode: string; status: string; differenceAddedPaise: number }>> {
  return apiRequest("POST", `/me/exchange/quotes/${encodeURIComponent(quoteCode)}/decide`, {
    accept,
  });
}

export interface ExchangeQuoteDetail {
  quoteCode: string;
  brand: string;
  model: string;
  storage: string;
  imeiLast4: string;
  quotedPaise: number;
  revisedPaise?: number | null;
  revisionReason?: string | null;
  status: string;
  expiresAt: string;
}

export async function getMyExchangeQuoteApi(
  quoteCode: string
): Promise<ApiResult<ExchangeQuoteDetail>> {
  return apiRequest("GET", `/me/exchange/quotes/${encodeURIComponent(quoteCode)}`);
}

export function getExchangeReceiptPdfUrl(receiptCode: string): string {
  return `/api/v1/me/exchange/receipts/${encodeURIComponent(receiptCode)}.pdf`;
}

export async function riderInspectExchangeApi(
  orderCode: string,
  body: {
    conditionMatch: boolean;
    revisedPaise?: number | null;
    reason?: string | null;
    imeiLast4: string;
  }
): Promise<
  ApiResult<{
    quoteCode: string;
    status: string;
    quotedPaise: number;
    revisedPaise: number | null;
  }>
> {
  return apiRequest("POST", `/delivery/${encodeURIComponent(orderCode)}/exchange/inspect`, body);
}

export async function riderHandoverExchangeApi(
  orderCode: string,
  body: { resetChecklist: Record<string, boolean>; photoKeys: string[] }
): Promise<ApiResult<{ receiptCode: string; status: string }>> {
  return apiRequest("POST", `/delivery/${encodeURIComponent(orderCode)}/exchange/handover`, body);
}

export interface AdminExchangeLogItem {
  quoteCode: string;
  brand: string;
  model: string;
  storage: string;
  quotedPaise: number;
  revisedPaise: number | null;
  status: string;
  orderId: string | null;
  expiresAt: string;
}

export async function adminListExchangeLogApi(): Promise<
  ApiResult<{ items: AdminExchangeLogItem[] }>
> {
  return apiRequest("GET", "/admin/exchange/log");
}

export async function adminUpsertRateCardApi(body: {
  brand: string;
  model: string;
  storage: string;
  baseValuePaise: number;
  minValuePaise: number;
  active?: boolean;
}): Promise<ApiResult<{ id: string }>> {
  return apiRequest("POST", "/admin/exchange/rate-cards", body);
}
