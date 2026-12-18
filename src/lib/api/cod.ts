import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import { computeReconciliationMismatches, useHm } from "@/store/hm";
import type { HmActor, HmCodCollection, HmCodDeposit } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listCodCollections(partnerId?: string): Promise<ApiResult<HmCodCollection[]>> {
  const rows = useHm
    .getState()
    .codCollections.filter((c) => !partnerId || c.partnerId === partnerId);
  return { ok: true, data: rows };
}

export async function listCodDeposits(partnerId?: string): Promise<ApiResult<HmCodDeposit[]>> {
  const rows = useHm
    .getState()
    .codDeposits.filter((d) => !partnerId || d.partnerId === partnerId);
  return { ok: true, data: rows };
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
    () => apiRequest("GET", "/cod/reconciliation")
  );
}
