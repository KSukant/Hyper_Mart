import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface CodGateData {
  allowed: boolean;
  tier: "trusted" | "caution" | "prepaid_only";
  score: number;
  require20PctAdvance: boolean;
  advancePaise: number;
  codDuePaise: number;
  requireConfirm: boolean;
  reason?: string | null;
}

export interface CodTrustSummary {
  score: number;
  codTier: "trusted" | "caution" | "prepaid_only";
  successfulCodCount: number;
  failedCodCount: number;
  noShow30d: number;
  fakeRefusal30d: number;
  gate: CodGateData;
}

export async function fetchMyCodTrustApi(): Promise<ApiResult<CodTrustSummary>> {
  return apiRequest("GET", "/me/cod-trust");
}

export async function confirmCodOrderApi(
  orderCode: string
): Promise<ApiResult<{ orderCode: string; codConfirmedAt: string }>> {
  return apiRequest("POST", `/me/orders/${encodeURIComponent(orderCode)}/confirm-cod`);
}

export async function submitCodAppealApi(body: {
  orderCode?: string;
  reason: string;
}): Promise<ApiResult<{ caseCode: string; status: string }>> {
  return apiRequest("POST", "/me/cod-appeal", body);
}

export interface OpsCodOverview {
  customers: Array<{
    customerCode: string;
    name: string;
    score: number;
    codTier: string;
    successfulCodCount: number;
    failedCodCount: number;
    noShow30d: number;
    fakeRefusal30d: number;
  }>;
  appeals: Array<{
    caseCode: string;
    status: string;
    createdAt: string;
  }>;
}

export async function fetchOpsCodProtectionApi(): Promise<ApiResult<OpsCodOverview>> {
  return apiRequest("GET", "/operations/cod-protection");
}

export async function overrideCustomerTrustApi(
  customerCode: string,
  tier: string,
  reason: string
): Promise<ApiResult<{ customerCode: string; score: number; codTier: string }>> {
  return apiRequest("POST", `/operations/cod-protection/${encodeURIComponent(customerCode)}/override`, {
    tier,
    reason,
  });
}
