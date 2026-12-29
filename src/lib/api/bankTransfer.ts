import { apiRequest, ensureCsrfToken } from "./http";
import type { ApiResult } from "./types";

export interface CustomerBankTransferInfo {
  orderCode: string;
  orderStatus: string;
  reference: string;
  expectedPaise: number;
  receivedPaise: number;
  duePaise: number;
  overpaidPaise: number;
  status: "awaiting" | "partially_paid" | "paid" | "overpaid" | "expired" | "cancelled" | string;
  customerUtr: string | null;
  customerUtrAt: string | null;
  holdExpiresAt: string;
  shortfallLinkCode: string | null;
  shortfallPayPath: string | null;
  bankDetails: {
    accountName: string;
    accountNumber: string;
    ifsc: string;
    bankName: string;
    branch: string;
  };
}

export interface BankStatementImportRow {
  id: string;
  importCode: string;
  profile: string;
  uploadedBy: string;
  rowCount: number;
  creditCount: number;
  autoMatched: number;
  suggested: number;
  unmatched: number;
  createdAt: string;
}

export interface BankStatementLineRow {
  id: string;
  txnDate: string;
  amountPaise: number;
  narration: string;
  utr: string | null;
  payerName: string | null;
  status:
    | "auto_matched"
    | "suggested"
    | "unmatched"
    | "manually_matched"
    | "ignored"
    | "pending_approval"
    | string;
  matchedExpectationId: string | null;
  matchedOrderCode: string | null;
  matchedCustomerMasked: string | null;
  pendingMatchId: string | null;
}

export interface BankExpectationRow {
  id: string;
  orderCode: string;
  expectedPaise: number;
  receivedPaise: number;
  duePaise: number;
  status: string;
  customerUtr: string | null;
  holdExpiresAt: string;
  createdAt: string;
  customerMasked: string | null;
}

export interface BankReconciliationSummary {
  date: string;
  importedCreditsCount: number;
  importedCreditsPaise: number;
  autoMatchedCount: number;
  autoMatchedPaise: number;
  suggestedCount: number;
  manualMatchedCount: number;
  manualMatchedPaise: number;
  unmatchedCount: number;
  unmatchedPaise: number;
  awaitingExpectationsCount: number;
  awaitingExpectationsPaise: number;
  expiredCount: number;
}

export function getMyBankTransferApi(
  orderCode: string
): Promise<ApiResult<CustomerBankTransferInfo>> {
  return apiRequest("GET", `/me/orders/${encodeURIComponent(orderCode)}/bank-transfer`);
}

export function submitMyBankTransferUtrApi(
  orderCode: string,
  utr: string
): Promise<ApiResult<{ orderCode: string; customerUtr: string; customerUtrAt: string; status: string }>> {
  return apiRequest("POST", `/me/orders/${encodeURIComponent(orderCode)}/bank-transfer/utr`, {
    utr,
  });
}

export async function uploadBankStatementCsvApi(
  file: File,
  profile = "default"
): Promise<
  ApiResult<{
    importCode: string;
    rowCount: number;
    creditCount: number;
    autoMatched: number;
    suggested: number;
    unmatched: number;
    skippedDuplicates: number;
  }>
> {
  const csrf = await ensureCsrfToken();
  const form = new FormData();
  form.append("file", file);
  form.append("profile", profile);
  const res = await fetch("/api/v1/finance/bank-statements", {
    method: "POST",
    headers: csrf ? { "X-CSRF-Token": csrf } : {},
    body: form,
    credentials: "include",
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    return {
      ok: false,
      error: {
        code: payload?.error?.code ?? "UPLOAD_FAILED",
        message: payload?.error?.message ?? `Upload failed (${res.status})`,
        status: res.status,
      },
    };
  }
  return { ok: true, data: payload.data };
}

export function listBankLinesApi(
  status?: string
): Promise<ApiResult<{ items: BankStatementLineRow[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest("GET", `/finance/bank-lines${qs}`);
}

export function listBankExpectationsApi(
  status?: string
): Promise<ApiResult<{ items: BankExpectationRow[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest("GET", `/finance/bank-expectations${qs}`);
}

export function confirmSuggestedLineApi(
  lineId: string,
  expectationId?: string
): Promise<ApiResult<{ lineId: string; status: string }>> {
  return apiRequest("POST", `/finance/bank-lines/${encodeURIComponent(lineId)}/confirm`, {
    expectationId: expectationId ?? null,
  });
}

export function manualMatchLineApi(
  lineId: string,
  orderCode: string,
  reason: string
): Promise<
  ApiResult<{ lineId: string; status: string; requiresManagerApproval?: boolean }>
> {
  return apiRequest("POST", `/finance/bank-lines/${encodeURIComponent(lineId)}/manual-match`, {
    orderCode,
    reason,
  });
}

export function ignoreBankLineApi(
  lineId: string,
  reason = "Not an order payment"
): Promise<ApiResult<{ lineId: string; status: string }>> {
  return apiRequest("POST", `/finance/bank-lines/${encodeURIComponent(lineId)}/ignore`, {
    reason,
  });
}

export function approvePendingBankMatchApi(
  matchId: string
): Promise<ApiResult<{ lineId: string; status: string }>> {
  return apiRequest("POST", `/finance/bank-matches/${encodeURIComponent(matchId)}/approve`, {});
}

export function rejectPendingBankMatchApi(
  matchId: string,
  reason?: string
): Promise<ApiResult<{ lineId: string; status: string }>> {
  return apiRequest("POST", `/finance/bank-matches/${encodeURIComponent(matchId)}/reject`, {
    reason: reason ?? "Rejected",
  });
}

export function getBankReconciliationApi(
  dateStr?: string
): Promise<ApiResult<BankReconciliationSummary>> {
  const qs = dateStr ? `?date=${encodeURIComponent(dateStr)}` : "";
  return apiRequest("GET", `/finance/bank-reconciliation${qs}`);
}
