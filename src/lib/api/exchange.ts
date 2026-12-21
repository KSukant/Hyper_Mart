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
