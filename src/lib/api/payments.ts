import { useHm } from "@/store/hm";
import type { HmPayment } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listPayments(status?: HmPayment["status"]): Promise<ApiResult<HmPayment[]>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm.getState().payments.filter((p) => !status || p.status === status),
    }),
    () => apiRequest<HmPayment[]>("GET", `/payments${status ? `?status=${encodeURIComponent(status)}` : ""}`)
  );
}
