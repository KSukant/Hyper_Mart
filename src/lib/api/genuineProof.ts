import { apiRequest } from "@/lib/api/http";

export interface ProvenanceStep {
  key: string;
  title: string;
  detail: string;
  sourceLabel: string;
  date: string | null;
  missing: boolean;
}

export interface ProvenanceData {
  batchNo: string | null;
  expiryDate: string | null;
  sealCode: string | null;
  steps: ProvenanceStep[];
}

export interface SealVerifyResult {
  valid: boolean;
  message?: string;
  isOwner?: boolean;
  code?: string;
  kind?: "item" | "bag";
  orderCode?: string | null;
  productName?: string;
  shadeName?: string | null;
  batchNo?: string | null;
  expiryDate?: string | null;
  batchExpiryMonth?: string | null;
  packedAt?: string | null;
  packedByFirstName?: string | null;
  sealedAt?: string | null;
  deliveredAt?: string | null;
  alreadyVerifiedByBuyer?: boolean;
  firstVerifiedAt?: string | null;
  verifyCount?: number;
  provenance?: ProvenanceData | null;
}

export interface AuthenticityClaimItem {
  id: string;
  claimCode: string;
  orderItemId: string;
  sealCode: string | null;
  stockBatchId: string | null;
  photos: string[];
  description: string;
  status: "open" | "checking_with_brand" | "genuine" | "fake" | "withdrawn";
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  refundId: string | null;
  pickupId: string | null;
  supportCaseId: string | null;
  slaDueAt: string | null;
  createdAt: string | null;
}

export interface PackageSeal {
  id: string;
  code: string;
  kind: "item" | "bag";
  orderItemId: string | null;
  skuId: string | null;
  status: "printed" | "applied" | "void";
  printedAt: string | null;
  appliedAt: string | null;
}

export async function verifySealApi(code: string) {
  return apiRequest<SealVerifyResult>(
    "GET",
    `/seals/${encodeURIComponent(code.trim().toUpperCase())}/verify`
  );
}

export async function getProductProvenanceApi(slug: string) {
  return apiRequest<ProvenanceData>(
    "GET",
    `/products/${encodeURIComponent(slug)}/provenance`
  );
}

export async function getOrderItemProvenanceApi(orderCode: string, itemId: string) {
  return apiRequest<ProvenanceData>(
    "GET",
    `/me/orders/${encodeURIComponent(orderCode)}/items/${encodeURIComponent(itemId)}/provenance`
  );
}

export async function createAuthenticityClaimApi(
  orderCode: string,
  itemId: string,
  body: { photos: string[]; description: string; sealCode?: string | null }
) {
  return apiRequest<AuthenticityClaimItem>(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/items/${encodeURIComponent(itemId)}/authenticity-claims`,
    body
  );
}

export async function listMyAuthenticityClaimsApi() {
  return apiRequest<{ claims: AuthenticityClaimItem[] }>("GET", "/me/authenticity-claims");
}

export async function printPackageSealsApi(pkgId: string) {
  return apiRequest<{ seals: PackageSeal[] }>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(pkgId)}/seals/print`,
    {}
  );
}

export async function applyPackageSealApi(pkgId: string, code: string) {
  return apiRequest<PackageSeal>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(pkgId)}/seals/${encodeURIComponent(code)}/apply`,
    {}
  );
}

export async function reprintPackageSealApi(pkgId: string, code: string) {
  return apiRequest<PackageSeal>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(pkgId)}/seals/${encodeURIComponent(code)}/reprint`,
    {}
  );
}

export async function staffListAuthenticityClaimsApi(status?: string) {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ claims: AuthenticityClaimItem[] }>("GET", `/authenticity-claims${q}`);
}

export async function staffUpdateClaimStatusApi(
  claimId: string,
  body: { status: "checking_with_brand" | "withdrawn"; note: string }
) {
  return apiRequest<AuthenticityClaimItem>(
    "POST",
    `/authenticity-claims/${encodeURIComponent(claimId)}/status`,
    body
  );
}

export async function staffDecideClaimApi(
  claimId: string,
  body: { outcome: "genuine" | "fake"; note: string }
) {
  return apiRequest<AuthenticityClaimItem>(
    "POST",
    `/authenticity-claims/${encodeURIComponent(claimId)}/decide`,
    body
  );
}

export async function adminHoldBatchApi(batchId: string, reason: string) {
  return apiRequest<{ id: string; batchNo: string; status: string; holdReason: string | null }>(
    "POST",
    `/admin/batches/${encodeURIComponent(batchId)}/hold`,
    { reason }
  );
}

export async function adminReleaseBatchApi(batchId: string, reason: string) {
  return apiRequest<{ id: string; batchNo: string; status: string; holdReason: string | null }>(
    "POST",
    `/admin/batches/${encodeURIComponent(batchId)}/release`,
    { reason }
  );
}
