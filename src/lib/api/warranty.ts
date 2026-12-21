import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface WarrantyClaimSummary {
  claimCode: string;
  claimType: string;
  status: string;
  issueSummary: string;
  brandTicketNo?: string | null;
  createdAt: string;
}

export interface WarrantyRecordData {
  warrantyCode: string;
  orderCode: string;
  productCode: string;
  productName: string;
  serialNumber?: string | null;
  purchasedAt: string;
  expiresAt: string;
  status: string;
  serviceCenterPhone: string;
  serviceCenterAddress: string;
  coverageText: string;
  claims: WarrantyClaimSummary[];
}

export async function fetchMyWarrantiesApi(): Promise<
  ApiResult<{ items: WarrantyRecordData[] }>
> {
  return apiRequest("GET", "/me/warranties");
}

export async function openWarrantyClaimApi(
  warrantyCode: string,
  issueSummary: string,
  photoKeys: string[] = []
): Promise<
  ApiResult<{
    claimCode: string;
    claimType: string;
    status: string;
    warrantyCode: string;
  }>
> {
  return apiRequest("POST", `/me/warranties/${encodeURIComponent(warrantyCode)}/claims`, {
    issueSummary,
    photoKeys,
  });
}

export interface SupportWarrantyClaimRow {
  claimCode: string;
  warrantyCode: string;
  orderCode: string;
  productName: string;
  serialNumber?: string | null;
  customerName: string;
  issueSummary: string;
  claimType: string;
  status: string;
  brandTicketNo?: string | null;
  createdAt: string;
}

export async function fetchSupportWarrantyClaimsApi(): Promise<
  ApiResult<{ items: SupportWarrantyClaimRow[] }>
> {
  return apiRequest("GET", "/support/warranty-claims");
}

export async function updateSupportWarrantyClaimApi(
  claimCode: string,
  patch: { status: string; brandTicketNo?: string; note?: string }
): Promise<ApiResult<{ claimCode: string; status: string }>> {
  return apiRequest(
    "PATCH",
    `/support/warranty-claims/${encodeURIComponent(claimCode)}`,
    patch
  );
}
