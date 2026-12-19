import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import { computeReconciliationMismatches, useHm } from "@/store/hm";
import type { HmActor, HmCodCollection, HmCodDeposit } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import { refreshStaffData } from "./staffSync";
import type { ApiResult } from "./types";

export interface CodPartnerHeld {
  partnerCode: string;
  partnerName: string;
  collectionCount: number;
  cashInHandPaise: number;
}

export interface CodSummaryDeposit {
  depositCode: string;
  partnerCode: string;
  amountPaise: number;
  reference: string;
  status: string;
  mismatchType: string | null;
  mismatchNote: string | null;
  verifiedBy: string | null;
  approvedBy: string | null;
  createdAt: string;
}

export interface CodSummaryResponse {
  cashHeldByPartner: CodPartnerHeld[];
  depositsByStatus: Record<string, { count: number; totalPaise: number }>;
  deposits: CodSummaryDeposit[];
}

export function mapBackendDeposit(d: CodSummaryDeposit): HmCodDeposit {
  return {
    id: d.depositCode,
    source: "real",
    partnerId: d.partnerCode,
    orderIds: [],
    amount: d.amountPaise / 100,
    reference: d.reference,
    status: (d.status as HmCodDeposit["status"]) ?? "submitted",
    verifiedBy: d.verifiedBy ?? undefined,
    approvedBy: d.approvedBy ?? undefined,
    mismatchNote: d.mismatchNote ?? d.mismatchType ?? undefined,
    submittedAt: d.createdAt,
  };
}

export async function getCodSummaryApi(): Promise<ApiResult<CodSummaryResponse>> {
  return apiRequest<CodSummaryResponse>("GET", "/cod/summary");
}

export async function listCodCollections(partnerId?: string): Promise<ApiResult<HmCodCollection[]>> {
  const rows = useHm
    .getState()
    .codCollections.filter((c) => !partnerId || c.partnerId === partnerId);
  return { ok: true, data: rows };
}

export async function listCodDeposits(partnerId?: string): Promise<ApiResult<HmCodDeposit[]>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm.getState().codDeposits.filter((d) => !partnerId || d.partnerId === partnerId),
    }),
    async () => {
      const res = await getCodSummaryApi();
      if (!res.ok) return res;
      const mapped = res.data.deposits.map(mapBackendDeposit);
      return { ok: true, data: mapped.filter((d) => !partnerId || d.partnerId === partnerId) };
    }
  );
}

export async function submitCodDeposit(
  actor: HmActor,
  orderIds: string[],
  amount: number,
  reference: string
): Promise<ApiResult<HmCodDeposit>> {
  if (isApiDataSource()) return A.submitCodDepositApi(orderIds, amount, reference) as Promise<ApiResult<HmCodDeposit>>;
  return performAction({
    actor,
    action: "submit",
    entity: "cod_deposit",
    id: "new",
    payload: { orderIds, amount, reference },
  }) as ApiResult<HmCodDeposit>;
}

export async function verifyCodDeposit(
  actor: HmActor,
  depositId: string,
  mismatchType?: string,
  note?: string
): Promise<ApiResult<HmCodDeposit>> {
  if (isApiDataSource()) {
    const res = await apiRequest<CodSummaryDeposit>(
      "POST",
      `/cod/deposits/${encodeURIComponent(depositId)}/verify`,
      {
        decision: mismatchType ? "mismatch" : "verify",
        ...(mismatchType ? { mismatchType } : {}),
        ...(note ? { mismatchNote: note } : {}),
      }
    );
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendDeposit(res.data) };
  }
  return performAction({
    actor,
    action: "verify",
    entity: "cod_deposit",
    id: depositId,
    payload: { mismatchType },
    reason: note,
  }) as ApiResult<HmCodDeposit>;
}

export async function approveCodSettlement(
  actor: HmActor,
  depositId: string,
  note?: string
): Promise<ApiResult<HmCodDeposit>> {
  if (isApiDataSource()) {
    const res = await apiRequest<CodSummaryDeposit>(
      "POST",
      `/cod/deposits/${encodeURIComponent(depositId)}/settle`,
      { ...(note ? { note } : {}) }
    );
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendDeposit(res.data) };
  }
  return performAction({
    actor,
    action: "approve_settlement",
    entity: "cod_deposit",
    id: depositId,
    reason: note,
  }) as ApiResult<HmCodDeposit>;
}

export async function listReconciliationMismatches() {
  return withDataSource(
    () => ({ ok: true as const, data: computeReconciliationMismatches(useHm.getState()) }),
    () => apiRequest("GET", "/reports/payments")
  );
}
