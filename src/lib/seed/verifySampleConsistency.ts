import { buildSampleScenarios } from "@/data/seed/sampleOrders";
import { buildInitialStockLedger } from "@/data/inventory";
import { computeDashboardMetrics, computeReconciliationMismatches, toLegacyPlacedOrder, useHm, type HmDataState } from "@/store/hm";

export interface ConsistencyCheckItem {
  group: string;
  id: string;
  description: string;
  ok: boolean;
  detail: string;
}

export interface ConsistencyCheckReport {
  passed: boolean;
  total: number;
  failedCount: number;
  checks: ConsistencyCheckItem[];
}

export function verifySampleConsistency(state: HmDataState = useHm.getState()): ConsistencyCheckReport {
  const checks: ConsistencyCheckItem[] = [];
  const push = (group: string, id: string, description: string, ok: boolean, detail: string) => {
    checks.push({ group, id, description, ok, detail });
  };

  const scenarios = buildSampleScenarios();
  const sampleOrders = state.orders.filter((o) => o.source === "sample");
  const sampleOrderIds = new Set(sampleOrders.map((o) => o.id));
  const hasRealOrders = state.orders.some((o) => o.source !== "sample");

  push(
    "Presence",
    "sample-count",
    "All 5 sample orders (S1–S5) present and marked source='sample'",
    sampleOrders.length === 5 && scenarios.every((sc) => sampleOrders.some((o) => o.scenarioKey === sc.key)),
    `Found ${sampleOrders.length} sample orders (${sampleOrders.map((o) => o.scenarioKey).join(", ")})`
  );

  for (const sc of scenarios) {
    const o = sampleOrders.find((x) => x.scenarioKey === sc.key);
    if (!o) continue;

    // 1. Order math
    const preWeightItemsSum = o.items.reduce((s, l) => {
      return s + l.unitPrice * l.qtyOrdered;
    }, 0);
    const feesTotal = o.amounts.delivery + o.amounts.coldChain + o.amounts.heavy + o.amounts.cod;
    const expectedPayable = preWeightItemsSum + feesTotal;
    const postWeightLineSum = o.items.reduce((s, l) => s + l.lineTotal, 0);
    const expectedFinalPayable = postWeightLineSum + feesTotal;

    push(
      "Order",
      `${sc.key}-order-math`,
      `${sc.key}: itemsTotal === Σ(qty × unitPrice), payable & finalPayable match`,
      o.amounts.itemsTotal === preWeightItemsSum &&
        o.amounts.payable === expectedPayable &&
        o.amounts.finalPayable === expectedFinalPayable,
      `itemsTotal=${o.amounts.itemsTotal}/${preWeightItemsSum}, payable=${o.amounts.payable}/${expectedPayable}, finalPayable=${o.amounts.finalPayable}/${expectedFinalPayable}`
    );

    // 2. Payment
    const pay = state.payments.find((p) => p.orderId === o.id);
    const expectedPayStatus = sc.refundWeightAdjustment ? "partially_refunded" : "successful";
    push(
      "Payment",
      `${sc.key}-payment`,
      `${sc.key}: payment exists with amount === original payable & status ${expectedPayStatus}`,
      Boolean(pay && pay.amount === o.amounts.payable && pay.status === expectedPayStatus && pay.source === "sample"),
      pay ? `id=${pay.id}, amount=${pay.amount}, status=${pay.status}` : "missing payment"
    );

    if (sc.refundWeightAdjustment) {
      const rf = state.refunds.find((r) => r.orderId === o.id && r.source === "weight_adjustment");
      const diff = o.amounts.payable - o.amounts.finalPayable;
      const legacy = toLegacyPlacedOrder(o, state.refunds);
      push(
        "Payment",
        `${sc.key}-weight-refund`,
        `${sc.key}: weight difference credit/refund equals original - final and visible to customer/Finance`,
        Boolean(rf && diff > 0 && rf.amount === diff && rf.status === "successful" && legacy.refund?.amount === diff),
        rf ? `diff=${diff}, refund=${rf.amount} (${rf.status})` : `no weight refund (diff=${diff})`
      );
    }

    // 3. Tasks & timestamps
    const pick = state.pickingTasks.find((t) => t.orderId === o.id);
    const pack = state.packingTasks.find((t) => t.orderId === o.id);
    const qc = state.qcTasks.find((t) => t.orderId === o.id);
    const pickOk = Boolean(pick && pick.status === "completed" && pick.assignedTo === sc.actors.pickerId);
    const packOk = Boolean(pack && pack.status === "completed" && pack.assignedTo === sc.actors.packerId);
    const qcOk = Boolean(qc && qc.status === "passed" && qc.assignedTo === sc.actors.qcId);
    const timeOk = Boolean(
      pick?.completedAt &&
        pack?.startedAt &&
        pack?.completedAt &&
        qc?.completedAt &&
        pick.completedAt <= pack.startedAt &&
        pack.completedAt <= qc.completedAt
    );
    push(
      "Tasks",
      `${sc.key}-tasks`,
      `${sc.key}: pick, pack, QC tasks completed by scenario staff in timestamp order`,
      pickOk && packOk && qcOk && timeOk,
      `pick=${pick?.status}(${pick?.assignedTo}), pack=${pack?.status}(${pack?.assignedTo}), qc=${qc?.status}(${qc?.assignedTo})`
    );

    // 4. Packages & handover
    const pkgs = state.packages.filter((p) => p.orderId === o.id);
    const packedLineIds = new Set(pkgs.flatMap((p) => p.itemLineIds));
    const allLinesPacked = o.items.every((l) => packedLineIds.has(l.lineId));
    const allLabelsPrinted = pkgs.every((p) => p.labelPrinted && p.sealed);
    const pkgCountOk = pkgs.length === sc.packageTypes.length;
    const handovers = state.handoverLedger.filter((h) => h.orderId === o.id);
    const allHandedOver = pkgs.every((p) =>
      handovers.some((h) => h.packageId === p.id && h.fromStaffId === sc.actors.warehouseManagerId && h.toPartnerId === sc.actors.deliveryPartnerId)
    );
    push(
      "Packages",
      `${sc.key}-packages`,
      `${sc.key}: ${sc.packageTypes.length} package(s), labels printed, sealed, handed over to ${sc.actors.deliveryPartnerId}`,
      pkgCountOk && allLinesPacked && allLabelsPrinted && allHandedOver,
      `pkgs=${pkgs.map((p) => p.id).join(",")}, handovers=${handovers.length}`
    );

    if (sc.key === "S4") {
      const serialsOk = Boolean(
        qc?.serialNumbers &&
          o.items.every((l) => Boolean(l.serialNo && qc.serialNumbers?.[l.lineId]?.includes(l.serialNo)))
      );
      push(
        "Electronics Serials",
        "S4-serials",
        "S4: electronics items have serial numbers recorded & verified at QC",
        serialsOk,
        `itemSerials=${o.items.map((l) => l.serialNo).join(",")}`
      );
    }

    // 5. Delivery
    const del = state.deliveryAssignments.find((d) => d.orderId === o.id);
    push(
      "Delivery",
      `${sc.key}-delivery`,
      `${sc.key}: delivered by ${sc.actors.deliveryPartnerId} with code verification & POD proof`,
      Boolean(
        o.status === "delivered" &&
          del?.status === "delivered" &&
          del.partnerId === sc.actors.deliveryPartnerId &&
          !o.deliveryCodeLocked &&
          o.deliveryCodeAttempts <= 5 &&
          del.proof?.deliveredAt
      ),
      del ? `orderStatus=${o.status}, delStatus=${del.status}, proofAt=${del.proof?.deliveredAt}` : "missing delivery"
    );

    // 6. COD S3
    if (sc.codSettle) {
      const col = state.codCollections.find((c) => c.orderId === o.id);
      const dep = state.codDeposits.find((d) => d.orderIds.includes(o.id));
      push(
        "COD",
        `${sc.key}-cod`,
        "S3: COD expected === collected === deposited, verified by FIN-202 & settled by FIN-201",
        Boolean(
          col &&
            dep &&
            col.expected === o.amounts.finalPayable &&
            col.collected === o.amounts.finalPayable &&
            dep.amount === o.amounts.finalPayable &&
            dep.status === "settled" &&
            dep.verifiedBy &&
            dep.approvedBy
        ),
        col && dep ? `expected=${col.expected}, collected=${col.collected}, depositStatus=${dep.status}` : "missing COD collection/deposit"
      );
    }

    // 7. Status history ordering & audit presence
    let historyOrdered = true;
    for (let i = 1; i < o.statusHistory.length; i++) {
      if (o.statusHistory[i].at < o.statusHistory[i - 1].at) {
        historyOrdered = false;
        break;
      }
    }
    const auditForOrder = state.auditLog.filter(
      (a) => a.entityId === o.id || a.entityId === qc?.id || a.entityId === del?.id
    );
    push(
      "History & Audit",
      `${sc.key}-history-audit`,
      `${sc.key}: status history non-decreasing & staff actions audited`,
      historyOrdered && o.statusHistory.length >= 10 && auditForOrder.length >= 5,
      `history=${o.statusHistory.length} steps, ordered=${historyOrdered}, auditEntries=${auditForOrder.length}`
    );
  }

  // 8. Stock reconciliation across every SKU touched by sample orders
  const soldQtyBySku = new Map<string, number>();
  for (const o of sampleOrders) {
    for (const line of o.items) {
      soldQtyBySku.set(line.productId + ":" + line.variantKey, (soldQtyBySku.get(line.productId + ":" + line.variantKey) ?? 0) + line.pickedQty);
    }
  }
  const initialLedger = buildInitialStockLedger();
  let stockOk = true;
  let stockDetail = `${soldQtyBySku.size} SKUs verified`;
  for (const [skuKey, soldQty] of soldQtyBySku.entries()) {
    const startRow = initialLedger.find((r) => r.sku === skuKey && r.warehouseId === "wh-cbe-01");
    const liveRow = state.stock.find((r) => r.sku === skuKey && r.warehouseId === "wh-cbe-01");
    const movs = state.stockMovements.filter((m) => m.sku === skuKey && sampleOrderIds.has(m.reference));
    const hasReserve = movs.some((m) => m.reason === "reserved");
    const hasPick = movs.some((m) => m.reason === "picked");
    const hasPack = movs.some((m) => m.reason === "packed");
    const hasSold = movs.some((m) => m.reason === "dispatched");
    if (!startRow || !liveRow || !hasReserve || !hasPick || !hasPack || !hasSold) {
      stockOk = false;
      stockDetail = `Missing stock or movement phases for ${skuKey}`;
      break;
    }
    if (!hasRealOrders) {
      if (liveRow.reserved !== 0 || liveRow.picked !== 0 || liveRow.packed !== 0 || liveRow.onHand !== startRow.onHand - soldQty) {
        stockOk = false;
        stockDetail = `${skuKey}: onHand=${liveRow.onHand} vs expected=${startRow.onHand - soldQty}, reserved=${liveRow.reserved}, picked=${liveRow.picked}, packed=${liveRow.packed}`;
        break;
      }
    }
  }
  push("Stock", "stock-reconciliation", "Starting onHand - sold === current onHand; reserved/picked/packed settled & movements present", stockOk, stockDetail);

  // 9. Cross-portal totals & zero reconciliation mismatches
  const mismatches = computeReconciliationMismatches(state);
  push("Finance", "zero-mismatches", "Reconciliation report has 0 mismatches across COD & refunds", mismatches.length === 0, `${mismatches.length} mismatches`);

  const metrics = computeDashboardMetrics(state);
  const sampleFinalSum = sampleOrders.reduce((s, o) => s + o.amounts.finalPayable, 0);
  const metricsOk = hasRealOrders
    ? metrics.deliveredCount >= 5 && metrics.netRevenue >= sampleFinalSum
    : metrics.totalOrders === 5 &&
      metrics.deliveredCount === 5 &&
      metrics.netRevenue === sampleFinalSum &&
      metrics.ordersByDomain.food >= 2 &&
      metrics.ordersByDomain.fashion >= 2 &&
      metrics.ordersByDomain.beauty >= 2 &&
      metrics.ordersByDomain.electronics >= 2;
  push(
    "Cross-Portal",
    "dashboard-metrics",
    "Admin/Ops/Finance/Warehouse dashboards report exact sample delivered counts and net revenue",
    metricsOk,
    `totalOrders=${metrics.totalOrders}, delivered=${metrics.deliveredCount}, netRevenue=₹${metrics.netRevenue} (samples=₹${sampleFinalSum})`
  );

  const failedCount = checks.filter((c) => !c.ok).length;
  return { passed: failedCount === 0, total: checks.length, failedCount, checks };
}
