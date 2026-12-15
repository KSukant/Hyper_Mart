import { useHm } from "@/store/hm";
import type { HmPayment } from "@/store/hmTypes";
import type { ApiResult } from "./types";

export async function listPayments(status?: HmPayment["status"]): Promise<ApiResult<HmPayment[]>> {
  const rows = useHm
    .getState()
    .payments.filter((p) => !status || p.status === status);
  return { ok: true, data: rows };
}
