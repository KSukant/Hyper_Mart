import { computeDashboardMetrics, computeReconciliationMismatches, useHm } from "@/store/hm";
import type { ApiResult } from "./types";

export async function getDashboardMetrics(): Promise<ApiResult<ReturnType<typeof computeDashboardMetrics>>> {
  return { ok: true, data: computeDashboardMetrics(useHm.getState()) };
}

export async function getReconciliationSummary() {
  const s = useHm.getState();
  return {
    ok: true as const,
    data: {
      mismatches: computeReconciliationMismatches(s),
      codCollections: s.codCollections,
      codDeposits: s.codDeposits,
      refunds: s.refunds,
      payments: s.payments,
    },
  };
}
