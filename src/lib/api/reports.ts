import { computeDashboardMetrics, computeReconciliationMismatches, useHm } from "@/store/hm";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function getDashboardMetrics(): Promise<ApiResult<ReturnType<typeof computeDashboardMetrics>>> {
  return withDataSource(
    () => ({ ok: true, data: computeDashboardMetrics(useHm.getState()) }),
    () => apiRequest("GET", "/reports/dashboard")
  );
}

export async function getReconciliationSummary() {
  return withDataSource(
    () => {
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
    },
    () => apiRequest("GET", "/reports/reconciliation")
  );
}
