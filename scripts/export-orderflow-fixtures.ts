import fs from "node:fs";
import path from "node:path";

// Minimal localStorage shim for Node tsx execution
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

import { ORDER_STATUS_META } from "../src/lib/orderFlow";

const OUT_PATH = path.resolve("backend/tests/fixtures/orderflow_parity.json");

function main() {
  const transitions = {
    operations: {
      hold: { from: ["confirmed"], to: "on_hold", role: "operations_manager" },
      unhold: { from: ["on_hold"], to: "confirmed", role: "operations_manager" },
      release: { from: ["confirmed", "on_hold"], to: "released", role: "operations_manager" },
    },
    warehouse: {
      start_pick: { from: ["released"], to: "picking", role: "picker" },
      complete_pick: { from: ["picking"], to: "picked", role: "picker" },
      start_pack: { from: ["picked"], to: "packing", role: "packer" },
      complete_pack: { from: ["packing"], to: "qc_pending", role: "packer" },
      qc_fail: { from: ["qc_pending"], to: "packing", role: "quality_checker" },
      qc_pass: { from: ["qc_pending"], to: "ready_for_dispatch", role: "quality_checker" },
    },
  };

  const scenarios = [
    {
      name: "normal_cod_order",
      paymentMethod: "cod",
      initialStatus: "confirmed",
      steps: ["release", "start_pick", "scan_all", "complete_pick", "start_pack", "pack_all", "complete_pack", "qc_pass"],
      expectedFinalStatus: "ready_for_dispatch",
      expectedCreditPaise: 0,
      expectInvoice: true,
    },
    {
      name: "paid_online_order",
      paymentMethod: "upi",
      initialStatus: "placed",
      steps: ["verify_payment", "release", "start_pick", "scan_all", "complete_pick", "start_pack", "pack_all", "complete_pack", "qc_pass"],
      expectedFinalStatus: "ready_for_dispatch",
      expectedCreditPaise: 0,
      expectInvoice: true,
    },
    {
      name: "shortage_substitute",
      paymentMethod: "cod",
      substitutionPref: "substitute_similar",
      initialStatus: "confirmed",
      expectedItemStatus: "substituted",
      expectedFinalStatus: "ready_for_dispatch",
    },
    {
      name: "shortage_cancel_item",
      paymentMethod: "upi",
      substitutionPref: "cancel_item",
      initialStatus: "confirmed",
      expectedItemStatus: "cancelled",
      expectedFinalStatus: "ready_for_dispatch",
      expectCreditRefundRequest: true,
    },
    {
      name: "variable_weight_lower",
      paymentMethod: "upi",
      weightFactor: 0.95,
      expectedItemStatus: "weight_adjusted",
      expectedFinalStatus: "ready_for_dispatch",
      expectCreditRefundRequest: true,
    },
    {
      name: "qc_fail_then_pass",
      paymentMethod: "cod",
      steps: ["release", "complete_pick", "complete_pack", "qc_fail", "complete_pack", "qc_pass"],
      expectedAfterFailStatus: "packing",
      expectedFinalStatus: "ready_for_dispatch",
      expectInvoice: true,
    },
  ];

  const payload = {
    knownFrontendStatuses: Object.keys(ORDER_STATUS_META),
    transitions,
    scenarios,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  console.log(`Wrote ${scenarios.length} orderflow parity scenarios to ${OUT_PATH}`);
}

main();
