import * as A from "./staffActions";
import { availableOf, useHm } from "@/store/hm";
import type { HmActor, HmStockAdjustment, HmStockMovement, HmStockRecord } from "@/store/hmTypes";
import { performAction } from "@/lib/orderFlow";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listStock(warehouseId?: string): Promise<ApiResult<Array<HmStockRecord & { available: number }>>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm
        .getState()
        .stock.filter((r) => !warehouseId || r.warehouseId === warehouseId)
        .map((r) => ({ ...r, available: availableOf(r) })),
    }),
    () => apiRequest("GET", `/inventory${warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : ""}`)
  );
}

export async function listLowStock(warehouseId?: string): Promise<ApiResult<Array<HmStockRecord & { available: number }>>> {
  const rows = useHm
    .getState()
    .stock.filter((r) => (!warehouseId || r.warehouseId === warehouseId) && availableOf(r) <= r.reorderLevel)
    .map((r) => ({ ...r, available: availableOf(r) }));
  return { ok: true, data: rows };
}

export async function listMovements(sku?: string): Promise<ApiResult<HmStockMovement[]>> {
  const rows = useHm.getState().stockMovements.filter((m) => !sku || m.sku === sku);
  return { ok: true, data: rows };
}

export async function listStockAdjustments(): Promise<ApiResult<HmStockAdjustment[]>> {
  return { ok: true, data: useHm.getState().stockAdjustments };
}

export async function receiveGoods(
  actor: HmActor,
  sku: string,
  warehouseId: string,
  qty: number,
  batchNo?: string,
  expiryDate?: string
): Promise<ApiResult<HmStockMovement>> {
  if (isApiDataSource()) return A.receiveGoodsApi(sku, warehouseId, qty, batchNo, expiryDate);
  return performAction({
    actor,
    action: "receive_goods",
    entity: "inventory",
    id: sku,
    payload: { warehouseId, qty, batchNo, expiryDate },
  }) as ApiResult<HmStockMovement>;
}

export async function requestStockAdjustment(
  actor: HmActor,
  sku: string,
  warehouseId: string,
  qtyDelta: number,
  reason: string
): Promise<ApiResult<HmStockAdjustment>> {
  if (isApiDataSource()) return A.requestStockAdjustmentApi(sku, warehouseId, qtyDelta, reason);
  return performAction({
    actor,
    action: "request_adjustment",
    entity: "inventory",
    id: sku,
    payload: { warehouseId, qtyDelta },
    reason,
  }) as ApiResult<HmStockAdjustment>;
}

export async function decideStockAdjustment(
  actor: HmActor,
  adjustmentId: string,
  approve: boolean,
  note?: string
): Promise<ApiResult<HmStockAdjustment>> {
  if (isApiDataSource()) return A.decideStockAdjustmentApi(adjustmentId, approve, note);
  return performAction({
    actor,
    action: "decide_adjustment",
    entity: "inventory",
    id: adjustmentId,
    payload: { approve },
    reason: note,
  }) as ApiResult<HmStockAdjustment>;
}
