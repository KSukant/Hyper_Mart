import fs from "node:fs";
import path from "node:path";

if (typeof globalThis.localStorage === "undefined") {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

import { seedSampleOrders } from "../src/lib/seed/runSampleSeed";
import { computeDashboardMetrics, computeReconciliationMismatches, useHm } from "../src/store/hm";

const OUT_PATH = path.resolve("backend/tests/fixtures/report_parity.json");

async function main() {
  await seedSampleOrders();
  const state = useHm.getState();
  const metrics = computeDashboardMetrics(state);
  const mismatches = computeReconciliationMismatches(state);
  const sampleOrders = state.orders.filter((o) => o.source === "sample");
  const refundsTotalRupees = state.refunds
    .filter((r) => r.status === "successful" || r.status === "processing")
    .reduce((s, r) => s + r.amount, 0);
  const codSettledRupees = state.codDeposits
    .filter((d) => d.status === "settled")
    .reduce((s, d) => s + d.amount, 0);

  const out = {
    exportedAt: new Date().toISOString(),
    sampleOrdersCount: sampleOrders.length,
    totalOrders: metrics.totalOrders,
    deliveredCount: metrics.deliveredCount,
    netRevenueRupees: metrics.netRevenue,
    netRevenuePaise: metrics.netRevenue * 100,
    ordersByDomain: metrics.ordersByDomain,
    refundsTotalPaise: refundsTotalRupees * 100,
    codSettledPaise: codSettledRupees * 100,
    mismatchCount: mismatches.length,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, "utf-8");
  console.log(`Wrote report parity fixture (netRevenue=${out.netRevenuePaise} paise) to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
