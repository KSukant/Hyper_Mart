import { create } from "zustand";
import { persist } from "zustand/middleware";
import { jsonStorage, safeLocalStorage } from "./persistStorage";
import { isApiDataSource } from "@/lib/api/http";
import { buildInitialStockLedger } from "@/data/inventory";
import { DEFAULT_OPERATIONAL_SETTINGS, type OperationalSettings } from "@/data/settings";
import { useOrders, type PlacedOrder } from "@/store";
import type { OrderStatus } from "@/types";
import type {
  CatalogOverride,
  HmAuditEntry,
  HmCodCollection,
  HmCodDeposit,
  HmCounters,
  HmDeliveryAssignment,
  HmException,
  HmHandoverEntry,
  HmNotification,
  HmOrder,
  HmOrderStatus,
  HmPackage,
  HmPackingTask,
  HmPayment,
  HmPickingTask,
  HmQcTask,
  HmRefund,
  HmReturn,
  HmStockAdjustment,
  HmStockMovement,
  HmStockRecord,
  HmStockTake,
  HmSupportCase,
} from "./hmTypes";

export * from "./hmTypes";

export function availableOf(rec: Pick<HmStockRecord, "onHand" | "reserved" | "picked" | "packed" | "damaged">): number {
  return Math.max(0, rec.onHand - rec.reserved - rec.picked - rec.packed - rec.damaged);
}

/** Generate sequential IDs stored in state counters (zero Math.random). */
export function allocateId(
  counters: HmCounters,
  prefix: string,
  nowDate = new Date()
): { id: string; nextCounters: HmCounters } {
  const istStr = nowDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
  const yyMmDd = istStr.replace(/-/g, "").slice(2); // YYMMDD
  if (prefix === "HM") {
    const seqNum = counters.orderDayKey === yyMmDd ? counters.orderDaySeq + 1 : 1;
    const id = `HM-${yyMmDd}-${String(seqNum).padStart(4, "0")}`;
    return {
      id,
      nextCounters: {
        ...counters,
        orderDayKey: yyMmDd,
        orderDaySeq: seqNum,
      },
    };
  }
  const nextVal = (counters.seq[prefix] ?? 0) + 1;
  const id = `${prefix}-${String(nextVal).padStart(4, "0")}`;
  return {
    id,
    nextCounters: {
      ...counters,
      seq: { ...counters.seq, [prefix]: nextVal },
    },
  };
}

export function mapHmToLegacyOrderStatus(s: HmOrderStatus): OrderStatus {
  switch (s) {
    case "placed":
      return "placed";
    case "confirmed":
    case "on_hold":
      return "confirmed";
    case "released":
    case "picking":
    case "exception":
    case "picked":
    case "packing":
    case "sent_back":
      return "picking";
    case "packed":
    case "qc_pending":
    case "qc_failed":
    case "qc_hold":
    case "qc_passed":
    case "ready_for_dispatch":
    case "assigned_to_partner":
    case "handed_over":
      return "packed";
    case "out_for_delivery":
    case "delivery_failed":
    case "reattempt_scheduled":
      return "out_for_delivery";
    case "delivered":
      return "delivered";
    case "cancelled":
    case "returned_to_warehouse":
      return "cancelled";
  }
}

export function toLegacyPlacedOrder(o: HmOrder, refunds: HmRefund[] = []): PlacedOrder {
  const legacyStatus = mapHmToLegacyOrderStatus(o.status);
  const matchingRefund = refunds.find((r) => r.orderId === o.id);
  const lineStatusMap = (st: HmOrder["items"][number]["itemStatus"]): OrderStatus => {
    if (st === "cancelled") return "cancelled";
    return legacyStatus;
  };
  return {
    id: o.id,
    customerId: o.customerId,
    placedAt: o.createdAt,
    cityId: o.cityId,
    warehouseId: o.warehouseId,
    addressId: o.address.id || "addr",
    address: o.address,
    status: legacyStatus,
    lines: o.items.map((it) => ({
      productId: it.productId,
      variantKey: it.variantKey,
      qty: it.qtyOrdered,
      unitPrice: it.unitPrice,
      returnPolicyId: it.returnPolicyId,
      returnPolicyVersion: it.returnPolicyVersion,
      grade: it.grade,
      ripeness: it.ripeness,
      substitution: it.substitution,
      actualWeight: it.actualWeightGrams ? `${it.actualWeightGrams} g` : it.estimatedWeightGrams ? `${it.estimatedWeightGrams} g` : undefined,
      batchNo: it.batchNo,
      serialNo: it.serialNo,
      lineStatus: lineStatusMap(it.itemStatus),
    })),
    charges: {
      itemsTotal: o.amounts.itemsTotal,
      delivery: o.amounts.delivery,
      coldChain: o.amounts.coldChain,
      heavy: o.amounts.heavy,
      cod: o.amounts.cod,
      discount: o.amounts.discount,
      total: o.amounts.finalPayable,
    },
    payment: {
      method: o.paymentMethod,
      status:
        o.paymentStatus === "successful" || o.paymentStatus === "refunded" || o.paymentStatus === "partially_refunded"
          ? "paid"
          : o.paymentMethod === "cod"
          ? "cod_due"
          : o.paymentStatus === "failed"
          ? "failed"
          : "pending",
      reference: o.paymentId,
    },
    slot: { date: o.slot.date, slotId: o.slot.slotId },
    timeline: o.statusHistory.map((h) => ({
      status: mapHmToLegacyOrderStatus(h.to),
      at: h.at,
      note: h.note,
    })),
    shipments: [
      {
        label: o.items.some((x) => x.department === "food") ? "Fresh & Chilled" : "Standard Shipment",
        date: o.slot.date,
        slotLabel: o.slot.slotLabel,
        productIds: o.items.map((x) => x.productId),
      },
    ],
    gift: o.gift,
    installationSlot: o.installationSlot,
    refund: matchingRefund
      ? {
          amount: matchingRefund.amount,
          expected: o.updatedAt.slice(0, 10),
          status:
            matchingRefund.status === "successful"
              ? "Refunded"
              : matchingRefund.status === "rejected"
              ? "Refund rejected"
              : `Refund ${matchingRefund.status.replace(/_/g, " ")}`,
        }
      : undefined,
  };
}

export interface HmDataState {
  counters: HmCounters;
  orders: HmOrder[];
  payments: HmPayment[];
  stock: HmStockRecord[];
  stockMovements: HmStockMovement[];
  pickingTasks: HmPickingTask[];
  packingTasks: HmPackingTask[];
  qcTasks: HmQcTask[];
  packages: HmPackage[];
  deliveryAssignments: HmDeliveryAssignment[];
  handoverLedger: HmHandoverEntry[];
  codCollections: HmCodCollection[];
  codDeposits: HmCodDeposit[];
  returns: HmReturn[];
  refunds: HmRefund[];
  supportCases: HmSupportCase[];
  exceptions: HmException[];
  stockAdjustments: HmStockAdjustment[];
  stockTakes: HmStockTake[];
  notifications: HmNotification[];
  auditLog: HmAuditEntry[];
  settings: OperationalSettings;
  wallets: Record<string, number>;
  catalogOverrides: Record<string, CatalogOverride>;
}

export function buildEmptyHmState(preserveSettings?: OperationalSettings): HmDataState {
  return {
    counters: {
      orderDayKey: "",
      orderDaySeq: 0,
      seq: {},
    },
    orders: [],
    payments: [],
    stock: buildInitialStockLedger(),
    stockMovements: [],
    pickingTasks: [],
    packingTasks: [],
    qcTasks: [],
    packages: [],
    deliveryAssignments: [],
    handoverLedger: [],
    codCollections: [],
    codDeposits: [],
    returns: [],
    refunds: [],
    supportCases: [],
    exceptions: [],
    stockAdjustments: [],
    stockTakes: [],
    notifications: [],
    auditLog: [],
    settings: preserveSettings ?? { ...DEFAULT_OPERATIONAL_SETTINGS },
    wallets: {},
    catalogOverrides: {},
  };
}

export interface HmStore extends HmDataState {
  syncLegacyOrders: () => void;
  resetAllActivityData: (preserveSettings?: boolean) => void;
  setCatalogOverride: (productId: string, override: CatalogOverride) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (role?: string) => void;
}

export const useHm = create<HmStore>()(
  persist(
    (set, get) => ({
      ...buildEmptyHmState(),

      syncLegacyOrders: () => {
        // api mode: the storefront's order list comes from the server, never from this cache.
        if (isApiDataSource()) return;
        const s = get();
        const mapped = s.orders.map((o) => toLegacyPlacedOrder(o, s.refunds));
        useOrders.setState({ orders: mapped });
      },

      resetAllActivityData: (preserveSettings = true) => {
        const currentSettings = preserveSettings ? get().settings : { ...DEFAULT_OPERATIONAL_SETTINGS };
        const currentOverrides = get().catalogOverrides;
        const fresh = buildEmptyHmState(currentSettings);
        fresh.catalogOverrides = currentOverrides;
        set(fresh);
        useOrders.setState({ orders: [] });
        broadcastHmChange();
      },

      setCatalogOverride: (productId, override) => {
        set((s) => ({
          catalogOverrides: {
            ...s.catalogOverrides,
            [productId]: { ...s.catalogOverrides[productId], ...override },
          },
        }));
        broadcastHmChange();
      },

      markNotificationRead: (id) => {
        set((s) => ({
          notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
        }));
        broadcastHmChange();
      },

      markAllNotificationsRead: (role) => {
        set((s) => ({
          notifications: s.notifications.map((n) =>
            !role || n.targetRole === role || n.targetRole === "all" ? { ...n, read: true } : n
          ),
        }));
        broadcastHmChange();
      },
    }),
    {
      name: "hm-unified",
      version: 3,
      migrate: () => buildEmptyHmState(),
      storage: jsonStorage(safeLocalStorage),
      skipHydration: true,
      // api mode keeps staff data in memory only, so a shared device never holds it after sign-out.
      partialize: (s) => (isApiDataSource() ? ({} as typeof s) : s),
      onRehydrateStorage: () => (state) => {
        if (state && !isApiDataSource()) {
          const mapped = state.orders.map((o) => toLegacyPlacedOrder(o, state.refunds));
          useOrders.setState({ orders: mapped });
        }
      },
    }
  )
);

/* ── Cross-tab instant synchronization (Part H1) ── */
let hmChannel: BroadcastChannel | null = null;
const CHANNEL_NAME = "hypermart-unified-sync";
const apiRefetchListeners = new Set<() => void>();

export function onHmApiRefetch(listener: () => void): () => void {
  apiRefetchListeners.add(listener);
  return () => {
    apiRefetchListeners.delete(listener);
  };
}

function triggerApiRefetchListeners(): void {
  for (const fn of apiRefetchListeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function broadcastHmChange(): void {
  if (typeof window === "undefined") return;
  try {
    hmChannel ??= new BroadcastChannel(CHANNEL_NAME);
    hmChannel.postMessage({ type: "hm-updated", at: Date.now() });
  } catch {
    // Fallback handled by window storage listener below
  }
}

let syncStarted = false;
export function initHmSync(): void {
  if (typeof window === "undefined" || syncStarted) return;
  syncStarted = true;
  const isApi = isApiDataSource();
  if (!isApi && !useHm.persist.hasHydrated()) {
    void useHm.persist.rehydrate();
  }
  try {
    hmChannel = new BroadcastChannel(CHANNEL_NAME);
    hmChannel.onmessage = () => {
      if (isApi) {
        triggerApiRefetchListeners();
      } else {
        void useHm.persist.rehydrate();
      }
    };
  } catch {
    // Ignore when BroadcastChannel unsupported
  }
  window.addEventListener("storage", (e) => {
    if (!isApi && (e.key === "hm-unified" || e.key === "hm-orders" || e.key === "hm-staff")) {
      void useHm.persist.rehydrate();
    }
  });
}

/* ── Pure Computed Dashboard Selectors (Part E3) ── */

export function computeDashboardMetrics(s: HmDataState) {
  const activeOrders = s.orders.filter((o) => o.status !== "cancelled" && o.status !== "returned_to_warehouse");
  const totalOrders = s.orders.length;
  const deliveredOrders = s.orders.filter((o) => o.status === "delivered");
  const netRevenue = activeOrders.reduce((sum, o) => sum + o.amounts.finalPayable, 0);
  const averageOrderValue = activeOrders.length > 0 ? Math.round(netRevenue / activeOrders.length) : 0;

  const ordersByStatus = s.orders.reduce<Record<string, number>>((acc, o) => {
    acc[o.status] = (acc[o.status] ?? 0) + 1;
    return acc;
  }, {});

  const ordersByDomain = s.orders.reduce<Record<string, number>>((acc, o) => {
    const depts = new Set(o.items.map((i) => i.department));
    depts.forEach((d) => {
      acc[d] = (acc[d] ?? 0) + 1;
    });
    return acc;
  }, {});

  const lowStockSkus = s.stock.filter((r) => availableOf(r) <= r.reorderLevel && availableOf(r) > 0);
  const outOfStockSkus = s.stock.filter((r) => availableOf(r) === 0);
  const pendingRefunds = s.refunds.filter((r) => r.status === "requested" || r.status === "under_review" || r.status === "approved");
  const openExceptions = s.exceptions.filter((e) => e.status === "open");
  const pendingAdjustments = s.stockAdjustments.filter((a) => a.status === "pending");

  return {
    totalOrders,
    activeOrderCount: activeOrders.length,
    deliveredCount: deliveredOrders.length,
    cancelledCount: s.orders.filter((o) => o.status === "cancelled").length,
    netRevenue,
    averageOrderValue,
    ordersByStatus,
    ordersByDomain,
    lowStockCount: lowStockSkus.length,
    outOfStockCount: outOfStockSkus.length,
    pendingRefundsCount: pendingRefunds.length,
    openExceptionsCount: openExceptions.length,
    pendingAdjustmentsCount: pendingAdjustments.length,
  };
}

export function computeReconciliationMismatches(s: HmDataState) {
  const items: Array<{
    id: string;
    type: "cod_collection_diff" | "cod_deposit_mismatch" | "missing_cod_collection" | "refund_exceeds_payment";
    orderId?: string;
    depositId?: string;
    expected: number;
    actual: number;
    difference: number;
    detail: string;
  }> = [];

  for (const c of s.codCollections) {
    if (c.difference !== 0 || c.status === "mismatch") {
      items.push({
        id: `rec-col-${c.id}`,
        type: "cod_collection_diff",
        orderId: c.orderId,
        expected: c.expected,
        actual: c.collected,
        difference: c.difference,
        detail: c.reason || `COD collection variance for ${c.orderId}`,
      });
    }
  }

  for (const d of s.codDeposits) {
    const linked = s.codCollections.filter((c) => d.orderIds.includes(c.orderId));
    const expectedSum = linked.reduce((sum, c) => sum + c.collected, 0);
    if (d.status === "mismatch" || d.amount !== expectedSum) {
      items.push({
        id: `rec-dep-${d.id}`,
        type: "cod_deposit_mismatch",
        depositId: d.id,
        expected: expectedSum,
        actual: d.amount,
        difference: d.amount - expectedSum,
        detail: d.mismatchNote || `Deposit ${d.id} amount differs from collected orders sum`,
      });
    }
  }

  for (const o of s.orders) {
    if (o.paymentMethod === "cod" && o.status === "delivered") {
      const col = s.codCollections.find((c) => c.orderId === o.id);
      if (!col) {
        items.push({
          id: `rec-nocod-${o.id}`,
          type: "missing_cod_collection",
          orderId: o.id,
          expected: o.amounts.finalPayable,
          actual: 0,
          difference: -o.amounts.finalPayable,
          detail: `Delivered COD order ${o.id} missing collection record`,
        });
      }
    }
    const pay = s.payments.find((p) => p.id === o.paymentId);
    const totalRefunded = s.refunds
      .filter((r) => r.orderId === o.id && r.status !== "rejected" && r.status !== "failed")
      .reduce((sum, r) => sum + r.amount, 0);
    if (pay && totalRefunded > pay.amount) {
      items.push({
        id: `rec-ref-${o.id}`,
        type: "refund_exceeds_payment",
        orderId: o.id,
        expected: pay.amount,
        actual: totalRefunded,
        difference: totalRefunded - pay.amount,
        detail: `Refunds (₹${totalRefunded}) exceed original payment (₹${pay.amount}) for ${o.id}`,
      });
    }
  }

  return items;
}
