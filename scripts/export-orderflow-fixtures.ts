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
    delivery: {
      assign: { from: ["ready_for_dispatch", "assigned_to_partner", "reattempt_scheduled"], to: "assigned_to_partner", role: "operations_manager" },
      handover: { from: ["assigned_to_partner"], to: "handed_over", role: "warehouse_manager" },
      start_delivery: { from: ["handed_over", "reattempt_scheduled"], to: "out_for_delivery", role: "delivery_partner" },
      complete_delivery: { from: ["out_for_delivery"], to: "delivered", role: "delivery_partner" },
      fail_delivery: { from: ["out_for_delivery"], to: "delivery_failed", role: "delivery_partner" },
      reattempt: { from: ["delivery_failed"], to: "reattempt_scheduled", role: "operations_manager" },
      mark_rto: { from: ["delivery_failed"], to: "returned_to_warehouse", role: "operations_manager" },
      rto_receive: { from: ["returned_to_warehouse"], to: "cancelled", role: "warehouse_manager" },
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
    {
      name: "delivery_online_code_success",
      paymentMethod: "upi",
      steps: ["assign", "handover", "start_delivery", "complete_delivery"],
      expectedFinalStatus: "delivered",
      expectProofOfDelivery: true,
      expectCodCollection: false,
    },
    {
      name: "delivery_cod_deposit_verify_settle",
      paymentMethod: "cod",
      steps: ["assign", "handover", "start_delivery", "complete_delivery", "submit_deposit", "verify_deposit", "settle_deposit"],
      expectedFinalStatus: "delivered",
      expectedDepositStatus: "settled",
      expectCodCollection: true,
    },
    {
      name: "delivery_wrong_code_lock_and_unlock",
      paymentMethod: "upi",
      steps: ["assign", "handover", "start_delivery", "wrong_code_5x", "unlock_code", "complete_delivery"],
      expectedLockStatusCode: 409,
      expectedFinalStatus: "delivered",
    },
    {
      name: "delivery_fail_then_reattempt_success",
      paymentMethod: "cod",
      steps: ["assign", "handover", "start_delivery", "fail_delivery", "reattempt", "start_delivery", "complete_delivery"],
      expectedFinalStatus: "delivered",
      expectCodCollection: true,
    },
    {
      name: "delivery_fail_then_rto_online_refund",
      paymentMethod: "upi",
      steps: ["assign", "handover", "start_delivery", "fail_delivery", "mark_rto", "rto_receive"],
      expectedFinalStatus: "cancelled",
      expectRtoRefundRequest: true,
    },
    {
      name: "delivery_fail_then_rto_cod_damaged",
      paymentMethod: "cod",
      steps: ["assign", "handover", "start_delivery", "fail_delivery", "mark_rto", "rto_receive_damaged"],
      expectedFinalStatus: "cancelled",
      expectRtoRefundRequest: false,
    },
    {
      name: "return_approved_pickup_restock_refund_released",
      paymentMethod: "upi",
      steps: ["request_return", "approve_return", "assign_pickup", "collect_pickup", "inspect_good", "approve_refund", "release_refund"],
      expectedReturnStatus: "inspected_accepted",
      expectedRefundStatus: "successful",
      expectRestock: true,
    },
    {
      name: "return_beauty_opened_rejected_at_inspection",
      paymentMethod: "upi",
      steps: ["request_return", "approve_return", "assign_pickup", "collect_pickup", "inspect_beauty_opened"],
      expectedReturnStatus: "rejected",
      expectRefundCreated: false,
    },
    {
      name: "return_electronics_serial_mismatch_rejected",
      paymentMethod: "upi",
      steps: ["request_return", "approve_return", "assign_pickup", "collect_pickup", "inspect_serial_mismatch"],
      expectedReturnStatus: "rejected",
      expectRefundCreated: false,
    },
    {
      name: "fresh_produce_complaint_goodwill_refund",
      paymentMethod: "upi",
      steps: ["request_return_fresh_produce", "support_request_refund", "approve_refund", "release_refund"],
      expectedKind: "support_case",
      expectedCaseCategory: "quality_complaint",
      expectedRefundStatus: "successful",
    },
    {
      name: "weight_credit_refund_released",
      paymentMethod: "upi",
      steps: ["weight_credit_created", "prepare_refund", "approve_refund", "release_refund"],
      expectedRefundSource: "weight_adjustment",
      expectedRefundStatus: "successful",
    },
    {
      name: "refund_rejected_by_finance",
      paymentMethod: "cod",
      steps: ["request_refund", "reject_refund"],
      expectedRefundStatus: "rejected",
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
