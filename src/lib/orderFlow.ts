import { isApiDataSource } from "@/lib/api/http";
import type {
  HmActor,
  HmAuditEntry,
  HmCodCollection,
  HmCodDeposit,
  HmException,
  HmNotification,
  HmOrder,
  HmOrderStatus,
  HmPackage,
  HmPackageChecklistItem,
  HmPackingTask,
  HmPickingTask,
  HmQcTask,
  HmRefund,
  HmReturn,
  HmStockAdjustment,
  HmStockMovement,
  HmStockRecord,
  HmSupportCase,
  RecordSource,
} from "@/store/hmTypes";
import { allocateId, availableOf, broadcastHmChange, toLegacyPlacedOrder, useHm } from "@/store/hm";
import { getPincodeArea, getProductById, getReturnPolicy } from "@/lib/catalog";
import { deliveryRules } from "@/mocks";
import { useOrders } from "@/store";
import type { Tone } from "@/components/ui/primitives";

// NOTE: Role checks here are UI-level during local browser prototype phase;
// the FastAPI backend will enforce RBAC server-side on every endpoint.

export type ActionErrorCode =
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_STATE"
  | "VALIDATION_ERROR"
  | "OUT_OF_STOCK";

export type ActionResult<T = unknown> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: { code: ActionErrorCode; message: string } };

/* ── Unified Status Badges & Customer Timeline (Part F3) ── */

export const ORDER_STATUS_META: Record<
  HmOrderStatus,
  { label: string; customerStep: string; tone: Tone }
> = {
  placed: { label: "Placed", customerStep: "Placed", tone: "grey" },
  confirmed: { label: "Confirmed", customerStep: "Payment confirmed", tone: "green" },
  on_hold: { label: "On hold", customerStep: "Payment confirmed", tone: "redSoft" },
  released: { label: "Released to WH", customerStep: "Processing", tone: "green" },
  picking: { label: "Picking", customerStep: "Processing", tone: "green" },
  exception: { label: "Shortage / Exception", customerStep: "Processing", tone: "redSoft" },
  picked: { label: "Picked", customerStep: "Processing", tone: "green" },
  packing: { label: "Packing", customerStep: "Processing", tone: "green" },
  sent_back: { label: "Sent back from packing", customerStep: "Processing", tone: "redSoft" },
  packed: { label: "Packed", customerStep: "Packed & checked", tone: "green" },
  qc_pending: { label: "QC pending", customerStep: "Packed & checked", tone: "lime" },
  qc_failed: { label: "QC failed", customerStep: "Packed & checked", tone: "redSoft" },
  qc_hold: { label: "QC on hold", customerStep: "Packed & checked", tone: "redSoft" },
  qc_passed: { label: "QC passed", customerStep: "Packed & checked", tone: "green" },
  ready_for_dispatch: { label: "Ready for dispatch", customerStep: "Packed & checked", tone: "green" },
  assigned_to_partner: { label: "Partner assigned", customerStep: "Packed & checked", tone: "lime" },
  handed_over: { label: "Handed over", customerStep: "Packed & checked", tone: "lime" },
  out_for_delivery: { label: "Out for delivery", customerStep: "Out for delivery", tone: "lime" },
  delivered: { label: "Delivered", customerStep: "Delivered", tone: "dark" },
  delivery_failed: { label: "Delivery failed", customerStep: "Out for delivery", tone: "redSoft" },
  reattempt_scheduled: { label: "Reattempt scheduled", customerStep: "Out for delivery", tone: "lime" },
  returned_to_warehouse: { label: "Returned to warehouse", customerStep: "Cancelled", tone: "redSoft" },
  cancelled: { label: "Cancelled", customerStep: "Cancelled", tone: "redSoft" },
};

export const CUSTOMER_TIMELINE_STEPS = [
  "Placed",
  "Payment confirmed",
  "Processing",
  "Packed & checked",
  "Out for delivery",
  "Delivered",
] as const;

export const ALLOWED_ORDER_TRANSITIONS: Record<HmOrderStatus, HmOrderStatus[]> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["released", "on_hold", "cancelled"],
  on_hold: ["released", "cancelled"],
  released: ["picking", "cancelled"],
  picking: ["picked", "exception", "cancelled"],
  exception: ["picking", "released", "cancelled"],
  picked: ["packing", "cancelled"],
  packing: ["qc_pending", "packed", "sent_back", "cancelled"],
  sent_back: ["picking", "packing", "cancelled"],
  packed: ["qc_pending", "cancelled"],
  qc_pending: ["qc_passed", "ready_for_dispatch", "qc_failed", "qc_hold", "cancelled"],
  qc_failed: ["qc_pending", "picking", "cancelled"],
  qc_hold: ["qc_pending", "cancelled"],
  qc_passed: ["ready_for_dispatch", "assigned_to_partner", "cancelled"],
  ready_for_dispatch: ["assigned_to_partner", "cancelled"],
  assigned_to_partner: ["handed_over", "ready_for_dispatch", "cancelled"],
  handed_over: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered", "delivery_failed", "cancelled"],
  delivery_failed: ["reattempt_scheduled", "returned_to_warehouse", "cancelled"],
  reattempt_scheduled: ["out_for_delivery", "returned_to_warehouse", "cancelled"],
  returned_to_warehouse: [],
  delivered: [],
  cancelled: [],
};

export function formatIst(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return iso;
  }
}

export function generateDeliveryCode(): string {
  const arr = new Uint32Array(1);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    throw new Error("Secure crypto RNG unavailable");
  }
  return String(1000 + (arr[0] % 9000));
}

export function evaluateReleaseChecklist(order: HmOrder, stockList: HmStockRecord[]) {
  // api mode: the backend decides whether an order may be released (payment, stock, warehouse).
  if (isApiDataSource() && order.releaseEligible !== undefined) {
    const paymentOk = order.paymentStatus === "successful" || order.paymentMethod === "cod";
    const rest = order.releaseEligible || !paymentOk;
    return {
      paymentOk,
      warehouseMatchesPincode: rest,
      addressServiceable: rest,
      stockReserved: rest,
      notCancelled: order.status !== "cancelled" && order.status !== "returned_to_warehouse",
      allOk: order.releaseEligible,
    };
  }
  const area = getPincodeArea(order.address.pincode);
  const paymentOk =
    order.paymentStatus === "successful" ||
    (order.paymentMethod === "cod" && area.serviceable);
  const warehouseMatchesPincode = area.warehouseId === order.warehouseId;
  const addressServiceable = area.serviceable;
  const stockReserved = order.items.every((line) => {
    const rec = stockList.find(
      (s) =>
        s.warehouseId === order.warehouseId &&
        s.productId === line.productId &&
        s.variantKey === line.variantKey
    );
    return rec && rec.reserved >= line.qtyOrdered;
  });
  const notCancelled = order.status !== "cancelled" && order.status !== "returned_to_warehouse";

  const allOk =
    paymentOk &&
    warehouseMatchesPincode &&
    addressServiceable &&
    stockReserved &&
    notCancelled;

  return {
    paymentOk,
    warehouseMatchesPincode,
    addressServiceable,
    stockReserved,
    notCancelled,
    allOk,
  };
}

export function buildPackageChecklist(order: HmOrder): HmPackageChecklistItem[] {
  const depts = new Set(order.items.map((i) => i.department));
  const items: HmPackageChecklistItem[] = [];
  if (depts.has("food")) {
    items.push({ id: "chk-food-temp", label: "Separate chilled, frozen & ambient items", checked: false });
    if (depts.size > 1) {
      items.push({ id: "chk-food-sep", label: "Separate food from non-food items", checked: false });
    }
  }
  if (depts.has("beauty")) {
    items.push({ id: "chk-beauty-seal", label: "Leak-proof inner wrap & tamper seal intact", checked: false });
  }
  if (depts.has("electronics")) {
    items.push({ id: "chk-elec-cushion", label: "Protective cushioning & fragile sticker applied", checked: false });
  }
  if (depts.has("fashion")) {
    items.push({ id: "chk-fash-tags", label: "Garment tags, labels & protective wrap intact", checked: false });
  }
  if (!items.length) {
    items.push({ id: "chk-general", label: "Box integrity & cushioning verified", checked: false });
  }
  return items;
}

export function buildQcChecklist(order: HmOrder): HmPackageChecklistItem[] {
  const depts = new Set(order.items.map((i) => i.department));
  const list: HmPackageChecklistItem[] = [
    { id: "qc-pkg-seals", label: "Package count, shipping labels & tamper seals match order", checked: false },
  ];
  if (depts.has("food")) {
    list.push({ id: "qc-food", label: "Food: freshness grade, remaining expiry & weighed weight verified", checked: false });
  }
  if (depts.has("fashion")) {
    list.push({ id: "qc-fashion", label: "Fashion: size, colour, stitch/defects & brand tags verified", checked: false });
  }
  if (depts.has("beauty")) {
    list.push({ id: "qc-beauty", label: "Beauty: shade match, inner seal, zero leakage & expiry verified", checked: false });
  }
  if (depts.has("electronics")) {
    list.push({ id: "qc-elec", label: "Electronics: model variant, accessories, serial number & damage check passed", checked: false });
  }
  return list;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(isoDate);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export function isStaffRoleAllowed(actor: HmActor, allowedRoles: string[]): boolean {
  if (actor.role === "system") return true;
  if (actor.role === "super_admin") return true;
  return allowedRoles.includes(actor.role);
}

/* ── Unified Atomic Action Pipeline (Part F2) ── */

export interface PerformActionInput {
  actor: HmActor;
  action: string;
  entity:
    | "order"
    | "picking_task"
    | "packing_task"
    | "qc_task"
    | "delivery"
    | "inventory"
    | "cod_deposit"
    | "refund"
    | "return"
    | "support_case"
    | "exception";
  id: string;
  payload?: Record<string, unknown>;
  reason?: string;
}

/* ── Seed Clock & Sample Provenance Helper (Step 3 — never used by normal UI) ── */
export interface SeedContext {
  at: string;
  source: "sample";
  scenarioKey?: string;
}

let _seedCtx: SeedContext | null = null;

export function getActiveSeedContext(): SeedContext | null {
  return _seedCtx;
}

export async function runWithSeedAt<T>(
  at: string,
  scenarioKey: string,
  fn: () => Promise<T> | T
): Promise<T> {
  const prev = _seedCtx;
  _seedCtx = { at, source: "sample", scenarioKey };
  try {
    return await fn();
  } finally {
    _seedCtx = prev;
  }
}

export function performAction(input: PerformActionInput): ActionResult {
  const { actor, action, entity, id, payload = {}, reason } = input;
  const seedCtx = _seedCtx;
  const nowIso = seedCtx?.at ?? new Date().toISOString();
  const isSample = seedCtx?.source === "sample";
  let counters = useHm.getState().counters;
  const nextId = (prefix: string) => {
    const res = allocateId(counters, prefix, new Date(nowIso));
    counters = res.nextCounters;
    return res.id;
  };

  // Tag any newly inserted records in this atomic commit as source: "sample" during seed runs
  const tagNew = <T extends { id: string }>(prevArr: T[], nextArr: T[] | undefined, asRefund = false): T[] | undefined => {
    if (!isSample || !nextArr) return nextArr;
    const prevIds = new Set(prevArr.map((x) => x.id));
    return nextArr.map((item) => {
      if (prevIds.has(item.id)) return item;
      return asRefund
        ? ({ ...item, recordSource: "sample" } as T)
        : ({ ...item, source: "sample" } as T);
    });
  };

  // Helper to commit an atomic update to hm store & sync customer legacy orders
  const commit = (
    updater: (state: ReturnType<typeof useHm.getState>) => Partial<ReturnType<typeof useHm.getState>>,
    auditMeta?: { before?: string; after?: string; targetEntity?: string; targetId?: string; note?: string },
    dataOut: unknown = { id },
    message?: string
  ): ActionResult => {
    useHm.setState((prev) => {
      const rawPatch = updater(prev);
      const patch: Partial<ReturnType<typeof useHm.getState>> = { ...rawPatch };
      if (isSample) {
        if (rawPatch.orders) patch.orders = tagNew(prev.orders, rawPatch.orders);
        if (rawPatch.payments) patch.payments = tagNew(prev.payments, rawPatch.payments);
        if (rawPatch.stockMovements) patch.stockMovements = tagNew(prev.stockMovements, rawPatch.stockMovements);
        if (rawPatch.pickingTasks) patch.pickingTasks = tagNew(prev.pickingTasks, rawPatch.pickingTasks);
        if (rawPatch.packingTasks) patch.packingTasks = tagNew(prev.packingTasks, rawPatch.packingTasks);
        if (rawPatch.qcTasks) patch.qcTasks = tagNew(prev.qcTasks, rawPatch.qcTasks);
        if (rawPatch.packages) patch.packages = tagNew(prev.packages, rawPatch.packages);
        if (rawPatch.deliveryAssignments) {
          patch.deliveryAssignments = tagNew(prev.deliveryAssignments, rawPatch.deliveryAssignments);
        }
        if (rawPatch.handoverLedger) patch.handoverLedger = tagNew(prev.handoverLedger, rawPatch.handoverLedger);
        if (rawPatch.codCollections) patch.codCollections = tagNew(prev.codCollections, rawPatch.codCollections);
        if (rawPatch.codDeposits) patch.codDeposits = tagNew(prev.codDeposits, rawPatch.codDeposits);
        if (rawPatch.returns) patch.returns = tagNew(prev.returns, rawPatch.returns);
        if (rawPatch.refunds) patch.refunds = tagNew(prev.refunds, rawPatch.refunds, true);
        if (rawPatch.supportCases) patch.supportCases = tagNew(prev.supportCases, rawPatch.supportCases);
        if (rawPatch.exceptions) patch.exceptions = tagNew(prev.exceptions, rawPatch.exceptions);
        if (rawPatch.notifications) patch.notifications = tagNew(prev.notifications, rawPatch.notifications);
      }
      const nextAudit: HmAuditEntry[] = auditMeta
        ? [
            {
              id: nextId("AUD"),
              source: (isSample ? "sample" : "real") as RecordSource,
              actor: `${actor.name} (${actor.id})`,
              role: actor.role,
              action,
              entity: auditMeta.targetEntity ?? entity,
              entityId: auditMeta.targetId ?? id,
              before: auditMeta.before,
              after: auditMeta.after,
              reason: reason ?? auditMeta.note,
              at: nowIso,
            },
            ...prev.auditLog.slice(0, 499),
          ]
        : prev.auditLog;
      return {
        ...patch,
        counters,
        auditLog: nextAudit,
      };
    });
    const updated = useHm.getState();
    useOrders.setState({
      orders: updated.orders.map((o) => toLegacyPlacedOrder(o, updated.refunds)),
    });
    broadcastHmChange();
    return { ok: true, data: dataOut, message };
  };

  const fail = (code: ActionErrorCode, message: string): ActionResult => ({
    ok: false,
    error: { code, message },
  });

  // Read LATEST state before every check
  const s = useHm.getState();

  /* ═══════════════════════════ ORDER ACTIONS ═══════════════════════════ */
  if (entity === "order") {
    const order = s.orders.find((o) => o.id === id);
    if (!order) return fail("NOT_FOUND", `Order ${id} not found.`);

    if (action === "release") {
      if (!isStaffRoleAllowed(actor, ["operations_manager"])) {
        return fail("FORBIDDEN", "Only Operations Manager can release orders.");
      }
      if (order.status === "released" || ["picking", "picked", "packing", "packed", "qc_pending", "qc_passed", "ready_for_dispatch", "assigned_to_partner", "handed_over", "out_for_delivery", "delivered"].includes(order.status)) {
        const last = [...order.statusHistory].reverse().find((h) => h.to === "released");
        return fail(
          "CONFLICT",
          `This order was already released${last ? ` by ${last.by} at ${formatIst(last.at)}` : ""}.`
        );
      }
      if (!["confirmed", "on_hold"].includes(order.status)) {
        return fail("INVALID_STATE", `Cannot release order in status "${order.status}".`);
      }
      const check = evaluateReleaseChecklist(order, s.stock);
      if (!check.allOk) {
        return fail("VALIDATION_ERROR", "Release checklist failed: verify payment, serviceable pincode, warehouse match & reserved stock.");
      }

      const pickId = nextId("PCK");
      const notifId = nextId("NTF");
      const newPickTask: HmPickingTask = {
        id: pickId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        status: "unassigned",
        createdAt: nowIso,
      };
      const newNotif: HmNotification = {
        id: notifId,
        targetRole: "warehouse_manager",
        type: "action",
        message: `Order ${order.id} released for warehouse picking.`,
        link: "/warehouse/assignments",
        read: false,
        at: nowIso,
      };
      const updatedOrder: HmOrder = {
        ...order,
        status: "released",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "released", at: nowIso, by: actor.name, role: actor.role, note: reason },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          pickingTasks: [...prev.pickingTasks.filter((t) => t.orderId !== order.id), newPickTask],
          notifications: [newNotif, ...prev.notifications],
        }),
        { before: order.status, after: "released" },
        updatedOrder,
        `Order ${order.id} released to warehouse.`
      );
    }

    if (action === "hold") {
      if (!isStaffRoleAllowed(actor, ["operations_manager"])) {
        return fail("FORBIDDEN", "Only Operations Manager can hold orders.");
      }
      if (!reason?.trim()) return fail("VALIDATION_ERROR", "Hold reason is required.");
      if (!["confirmed", "placed"].includes(order.status)) {
        return fail("INVALID_STATE", `Cannot hold order from "${order.status}".`);
      }
      const updatedOrder: HmOrder = {
        ...order,
        status: "on_hold",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "on_hold", at: nowIso, by: actor.name, role: actor.role, note: reason.trim() },
        ],
      };
      return commit(
        (prev) => ({ orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)) }),
        { before: order.status, after: "on_hold" },
        updatedOrder,
        `Order ${order.id} placed on hold.`
      );
    }

    if (action === "cancel") {
      const cancelReason = reason?.trim() || "";
      if (!cancelReason) return fail("VALIDATION_ERROR", "Cancellation reason is required.");
      if (["delivered", "cancelled", "returned_to_warehouse"].includes(order.status)) {
        return fail("CONFLICT", `Order ${order.id} is already "${order.status}".`);
      }
      // Enforce F1 cancellation matrix
      const preRelease = ["placed", "confirmed", "on_hold"].includes(order.status);
      const prePack = ["released", "picking", "exception", "picked", "packing", "sent_back"].includes(order.status);
      if (preRelease) {
        if (actor.role !== "customer" && !isStaffRoleAllowed(actor, ["support_agent", "support_lead", "operations_manager"])) {
          return fail("FORBIDDEN", "Not authorised to cancel pre-release order.");
        }
        if (actor.role === "customer" && order.customerId !== actor.id) {
          return fail("FORBIDDEN", "Customers can only cancel their own orders.");
        }
      } else if (prePack) {
        if (!isStaffRoleAllowed(actor, ["support_agent", "support_lead", "operations_manager"])) {
          return fail("FORBIDDEN", "Orders already released to warehouse can only be cancelled by Support or Operations.");
        }
      } else {
        if (!isStaffRoleAllowed(actor, ["operations_manager"])) {
          return fail("FORBIDDEN", "Orders already packed/dispatched can only be cancelled by Operations Manager.");
        }
      }

      // Release stock from reserved/picked/packed back to available (onHand remains unchanged; reserved/picked/packed decremented)
      const movs: HmStockMovement[] = [];
      const nextStock = s.stock.map((rec) => {
        const line = order.items.find(
          (l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId && l.itemStatus !== "cancelled"
        );
        if (!line) return rec;
        let nextRec = { ...rec };
        const qty = line.qtyOrdered;
        if (["packed", "qc_pending", "qc_failed", "qc_hold", "qc_passed", "ready_for_dispatch", "assigned_to_partner", "handed_over", "out_for_delivery", "delivery_failed", "reattempt_scheduled"].includes(order.status)) {
          const d = Math.min(nextRec.packed, line.pickedQty || qty);
          nextRec.packed -= d;
          movs.push({
            id: nextId("MOV"),
            sku: rec.sku,
            warehouseId: rec.warehouseId,
            qty: d,
            fromState: "packed",
            toState: "available",
            reason: "released",
            reference: order.id,
            by: actor.id,
            at: nowIso,
          });
        } else if (["picked", "packing", "sent_back"].includes(order.status)) {
          const d = Math.min(nextRec.picked, line.pickedQty || qty);
          nextRec.picked -= d;
          movs.push({
            id: nextId("MOV"),
            sku: rec.sku,
            warehouseId: rec.warehouseId,
            qty: d,
            fromState: "picked",
            toState: "available",
            reason: "released",
            reference: order.id,
            by: actor.id,
            at: nowIso,
          });
        } else {
          const d = Math.min(nextRec.reserved, qty);
          nextRec.reserved -= d;
          movs.push({
            id: nextId("MOV"),
            sku: rec.sku,
            warehouseId: rec.warehouseId,
            qty: d,
            fromState: "reserved",
            toState: "available",
            reason: "released",
            reference: order.id,
            by: actor.id,
            at: nowIso,
          });
        }
        return nextRec;
      });

      const newRefunds: HmRefund[] = [];
      const newNotifs: HmNotification[] = [];
      if (order.paymentMethod !== "cod" && order.paymentStatus === "successful") {
        const rfId = nextId("REF");
        newRefunds.push({
          id: rfId,
          orderId: order.id,
          source: "cancellation",
          amount: order.amounts.finalPayable,
          method: order.paymentMethod,
          status: "requested",
          reason: `Order cancelled: ${cancelReason}`,
          createdAt: nowIso,
        });
        newNotifs.push({
          id: nextId("NTF"),
          targetRole: "finance_manager",
          type: "action",
          message: `Refund ${rfId} (₹${order.amounts.finalPayable}) created for cancelled prepaid order ${order.id}.`,
          link: "/portal/refund-processing",
          read: false,
          at: nowIso,
        });
      }

      const updatedOrder: HmOrder = {
        ...order,
        status: "cancelled",
        updatedAt: nowIso,
        cancellation: { by: actor.name, role: actor.role, reason: cancelReason, at: nowIso },
        items: order.items.map((l) => ({ ...l, itemStatus: "cancelled" })),
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "cancelled", at: nowIso, by: actor.name, role: actor.role, note: cancelReason },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          payments:
            order.paymentMethod === "cod"
              ? prev.payments.map((p) =>
                  p.orderId === order.id ? { ...p, status: "successful" as const, updatedAt: nowIso } : p
                )
              : prev.payments,
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          refunds: [...newRefunds, ...prev.refunds],
          notifications: [...newNotifs, ...prev.notifications],
        }),
        { before: order.status, after: "cancelled", note: cancelReason },
        updatedOrder,
        `Order ${order.id} cancelled.`
      );
    }

    if (action === "assign_warehouse_staff") {
      if (!isStaffRoleAllowed(actor, ["warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Warehouse Manager can assign warehouse staff.");
      }
      const pickerId = typeof payload.pickerId === "string" ? payload.pickerId : order.assignedPickerId;
      const packerId = typeof payload.packerId === "string" ? payload.packerId : order.assignedPackerId;
      const qcId = typeof payload.qcId === "string" ? payload.qcId : order.assignedQcId;
      if (!pickerId) return fail("VALIDATION_ERROR", "Select a picker to assign.");

      const updatedOrder: HmOrder = {
        ...order,
        assignedPickerId: pickerId,
        assignedPackerId: packerId,
        assignedQcId: qcId,
        updatedAt: nowIso,
      };

      const nextPickTasks = s.pickingTasks.map((t) =>
        t.orderId === order.id && (t.status === "unassigned" || t.status === "assigned")
          ? { ...t, assignedTo: pickerId, status: "assigned" as const }
          : t
      );
      const nextPackTasks = s.packingTasks.map((t) =>
        t.orderId === order.id && packerId && (t.status === "unassigned" || t.status === "assigned")
          ? { ...t, assignedTo: packerId, status: "assigned" as const }
          : t
      );
      const nextQcTasks = s.qcTasks.map((t) =>
        t.orderId === order.id && qcId && (t.status === "pending" || t.status === "assigned")
          ? { ...t, assignedTo: qcId, status: "assigned" as const }
          : t
      );

      const notifId = nextId("NTF");
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          pickingTasks: nextPickTasks,
          packingTasks: nextPackTasks,
          qcTasks: nextQcTasks,
          notifications: [
            {
              id: notifId,
              targetUser: pickerId,
              targetRole: "picker",
              type: "action",
              message: `Assigned picking task for order ${order.id}.`,
              link: "/warehouse/worker/picker/tasks",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.assignedPickerId ?? "unassigned", after: `picker=${pickerId},packer=${packerId ?? ""}` },
        updatedOrder,
        `Warehouse team assigned to ${order.id}.`
      );
    }

    if (action === "assign_partner") {
      if (!isStaffRoleAllowed(actor, ["operations_manager"])) {
        return fail("FORBIDDEN", "Only Operations Manager can assign a delivery partner.");
      }
      const partnerId = String(payload.partnerId ?? "").trim();
      if (!partnerId) return fail("VALIDATION_ERROR", "Select a delivery partner.");
      if (!["qc_passed", "ready_for_dispatch", "assigned_to_partner"].includes(order.status)) {
        return fail("INVALID_STATE", `Order must pass QC before assigning delivery partner (current: ${order.status}).`);
      }
      const orderPackages = s.packages.filter((p) => p.orderId === order.id);
      const pkgIds = orderPackages.length ? orderPackages.map((p) => p.id) : [`${order.id}-P1`];
      const existingAssignment = s.deliveryAssignments.find((d) => d.orderId === order.id);
      const delId = existingAssignment?.id ?? nextId("DEL");
      const codExpected = order.paymentMethod === "cod" ? order.amounts.finalPayable : 0;

      const updatedOrder: HmOrder = {
        ...order,
        assignedPartnerId: partnerId,
        status: "assigned_to_partner",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          {
            from: order.status,
            to: "assigned_to_partner",
            at: nowIso,
            by: actor.name,
            role: actor.role,
            note: `Assigned to partner ${partnerId}`,
          },
        ],
      };

      const nextAssignment = {
        id: delId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        partnerId,
        status: "assigned" as const,
        packageIds: pkgIds,
        collectedPackageIds: [],
        codExpected,
        attempts: existingAssignment?.attempts ?? [],
        assignedAt: nowIso,
        updatedAt: nowIso,
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          deliveryAssignments: existingAssignment
            ? prev.deliveryAssignments.map((d) => (d.id === existingAssignment.id ? nextAssignment : d))
            : [...prev.deliveryAssignments, nextAssignment],
          notifications: [
            {
              id: nextId("NTF"),
              targetUser: partnerId,
              targetRole: "delivery_partner",
              type: "action",
              message: `New delivery assignment for ${order.id} (${pkgIds.length} package${pkgIds.length > 1 ? "s" : ""}).`,
              link: "/delivery-partner/tasks",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.assignedPartnerId ?? "unassigned", after: partnerId },
        updatedOrder,
        `Delivery partner ${partnerId} assigned to ${order.id}.`
      );
    }

    if (action === "confirm_handover") {
      if (!isStaffRoleAllowed(actor, ["warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Warehouse Manager can confirm parcel handover.");
      }
      if (order.status !== "assigned_to_partner") {
        return fail("INVALID_STATE", `Order must have an assigned delivery partner before handover (current: ${order.status}).`);
      }
      const assignment = s.deliveryAssignments.find((d) => d.orderId === order.id);
      if (!assignment || assignment.status === "rejected") {
        return fail("VALIDATION_ERROR", "No active accepted/assigned delivery partner found for handover.");
      }
      const tickedIds = Array.isArray(payload.packageIds) ? (payload.packageIds as string[]) : assignment.packageIds;
      const missingPkg = assignment.packageIds.find((p) => !tickedIds.includes(p));
      if (missingPkg) {
        return fail("VALIDATION_ERROR", `Confirm all packages before handover (missing ${missingPkg}).`);
      }

      const ledgerEntries = assignment.packageIds.map((pkgId) => ({
        id: nextId("HND"),
        packageId: pkgId,
        orderId: order.id,
        fromStaffId: actor.id,
        toPartnerId: assignment.partnerId,
        direction: "outbound" as const,
        at: nowIso,
        conditionNote: String(payload.note ?? "All seals intact"),
      }));

      const updatedOrder: HmOrder = {
        ...order,
        status: "handed_over",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          {
            from: order.status,
            to: "handed_over",
            at: nowIso,
            by: actor.name,
            role: actor.role,
            note: `Handed over ${assignment.packageIds.join(", ")} to ${assignment.partnerId}`,
          },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id
              ? { ...d, status: "handed_over", collectedPackageIds: [...assignment.packageIds], updatedAt: nowIso }
              : d
          ),
          handoverLedger: [...ledgerEntries, ...prev.handoverLedger],
          notifications: [
            {
              id: nextId("NTF"),
              targetUser: assignment.partnerId,
              targetRole: "delivery_partner",
              type: "action",
              message: `Warehouse handed over ${order.id} packages. Ready to start delivery.`,
              link: "/delivery-partner/tasks",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "handed_over" },
        updatedOrder,
        `Handover confirmed for ${order.id}.`
      );
    }

    if (action === "failed_delivery_disposition") {
      if (!isStaffRoleAllowed(actor, ["operations_manager"])) {
        return fail("FORBIDDEN", "Only Operations Manager can schedule reattempt or return to warehouse.");
      }
      if (order.status !== "delivery_failed") {
        return fail("INVALID_STATE", `Order is not in delivery_failed state.`);
      }
      const mode = String(payload.disposition ?? "reattempt");
      const targetStatus: HmOrderStatus = mode === "return" ? "returned_to_warehouse" : "reattempt_scheduled";
      const newRefunds: HmRefund[] = [];
      let nextStock = s.stock;
      const movs: HmStockMovement[] = [];

      if (mode === "return") {
        // Return packed stock back to onHand available
        nextStock = s.stock.map((rec) => {
          const line = order.items.find(
            (l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId && l.itemStatus !== "cancelled"
          );
          if (!line) return rec;
          const d = Math.min(rec.packed, line.pickedQty || line.qtyOrdered);
          movs.push({
            id: nextId("MOV"),
            sku: rec.sku,
            warehouseId: rec.warehouseId,
            qty: d,
            fromState: "packed",
            toState: "available",
            reason: "returned",
            reference: order.id,
            by: actor.id,
            at: nowIso,
          });
          return { ...rec, packed: rec.packed - d };
        });

        if (order.paymentMethod !== "cod" && order.paymentStatus === "successful") {
          newRefunds.push({
            id: nextId("REF"),
            orderId: order.id,
            source: "return",
            amount: order.amounts.finalPayable,
            method: order.paymentMethod,
            status: "requested",
            reason: `Returned to warehouse after failed delivery: ${reason || "Operations disposition"}`,
            createdAt: nowIso,
          });
        }
      }

      const updatedOrder: HmOrder = {
        ...order,
        status: targetStatus,
        deliveryCodeAttempts: 0,
        deliveryCodeLocked: false,
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: targetStatus, at: nowIso, by: actor.name, role: actor.role, note: reason },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          payments:
            order.paymentMethod === "cod"
              ? prev.payments.map((p) =>
                  p.orderId === order.id ? { ...p, status: "successful" as const, updatedAt: nowIso } : p
                )
              : prev.payments,
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          refunds: [...newRefunds, ...prev.refunds],
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.orderId === order.id
              ? { ...d, status: mode === "return" ? "returned_to_warehouse" : "reattempt_scheduled", updatedAt: nowIso }
              : d
          ),
        }),
        { before: order.status, after: targetStatus },
        updatedOrder,
        mode === "return" ? `Order ${order.id} returned to warehouse.` : `Reattempt scheduled for ${order.id}.`
      );
    }
  }

  /* ═══════════════════════════ PICKING ACTIONS ═══════════════════════════ */
  if (entity === "picking_task") {
    const task = s.pickingTasks.find((t) => t.id === id || t.orderId === id);
    if (!task) return fail("NOT_FOUND", `Picking task ${id} not found.`);
    const order = s.orders.find((o) => o.id === task.orderId);
    if (!order) return fail("NOT_FOUND", `Order ${task.orderId} not found.`);

    const canAccess =
      isStaffRoleAllowed(actor, ["warehouse_manager"]) ||
      (actor.role === "picker" && (task.assignedTo === actor.id || (!task.assignedTo && s.settings.allowWorkerSelfClaim)));
    if (!canAccess) {
      return fail("FORBIDDEN", "Not assigned to you.");
    }

    if (task.status === "completed") {
      return fail("CONFLICT", `Already completed by ${task.completedBy ?? "another picker"} at ${formatIst(task.completedAt ?? nowIso)}.`);
    }

    if (action === "start") {
      if (actor.role !== "picker" && actor.role !== "super_admin") {
        return fail("FORBIDDEN", "Only the assigned Picker can start picking.");
      }
      if (task.status === "in_progress") return fail("CONFLICT", "Picking already started.");
      return commit(
        (prev) => ({
          pickingTasks: prev.pickingTasks.map((t) =>
            t.id === task.id ? { ...t, assignedTo: actor.id, status: "in_progress", startedAt: nowIso } : t
          ),
          orders: prev.orders.map((o) =>
            o.id === order.id
              ? {
                  ...o,
                  status: "picking",
                  updatedAt: nowIso,
                  statusHistory: [...o.statusHistory, { from: o.status, to: "picking", at: nowIso, by: actor.name, role: actor.role }],
                }
              : o
          ),
        }),
        { before: task.status, after: "in_progress" },
        { ...task, status: "in_progress" }
      );
    }

    if (action === "scan_line") {
      if (task.status !== "in_progress") {
        return fail("INVALID_STATE", "Start picking before scanning items.");
      }
      const lineId = String(payload.lineId ?? "");
      const scannedBarcode = String(payload.barcode ?? "").trim().toUpperCase();
      const line = order.items.find((l) => l.lineId === lineId);
      if (!line) return fail("NOT_FOUND", "Pick line not found.");

      if (scannedBarcode !== line.barcode.toUpperCase()) {
        return fail("VALIDATION_ERROR", `Wrong item – scan ${line.name} (${line.barcode})`);
      }
      const nextPickedQty = typeof payload.qty === "number" ? payload.qty : line.qtyOrdered;
      if (nextPickedQty > line.qtyOrdered) {
        return fail("VALIDATION_ERROR", `Picked quantity (${nextPickedQty}) cannot exceed required (${line.qtyOrdered}).`);
      }

      const updatedOrder: HmOrder = {
        ...order,
        items: order.items.map((l) =>
          l.lineId === lineId
            ? {
                ...l,
                scannedAtPick: true,
                pickedQty: nextPickedQty,
                shortQty: Math.max(0, l.qtyOrdered - nextPickedQty),
                serialNo: typeof payload.serialNo === "string" && payload.serialNo.trim() ? payload.serialNo.trim() : l.serialNo,
                serialNumbers: Array.isArray(payload.serialNumbers)
                  ? (payload.serialNumbers as string[])
                  : typeof payload.serialNo === "string" && payload.serialNo.trim()
                  ? [payload.serialNo.trim()]
                  : l.serialNumbers,
                itemStatus: l.soldByWeight && l.actualWeightGrams ? "weight_adjusted" : "normal",
              }
            : l
        ),
        updatedAt: nowIso,
      };
      return commit(
        (prev) => ({ orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)) }),
        { before: `unscanned`, after: `scanned:${line.barcode}` },
        updatedOrder,
        `Scanned ${line.name}.`
      );
    }

    if (action === "record_weight") {
      const lineId = String(payload.lineId ?? "");
      const actualWeightGrams = Number(payload.actualWeightGrams ?? 0);
      const overrideAllowed = Boolean(payload.managerOverride && isStaffRoleAllowed(actor, ["warehouse_manager"]));
      const line = order.items.find((l) => l.lineId === lineId);
      if (!line) return fail("NOT_FOUND", "Order line not found.");
      if (!line.soldByWeight || !line.estimatedWeightGrams) {
        return fail("VALIDATION_ERROR", `${line.name} is not sold by weight.`);
      }
      const minW = Math.round(line.estimatedWeightGrams * 0.9);
      const maxW = Math.round(line.estimatedWeightGrams * 1.1);
      if ((actualWeightGrams < minW || actualWeightGrams > maxW) && !overrideAllowed) {
        return fail(
          "VALIDATION_ERROR",
          `Actual weight (${actualWeightGrams}g) is outside ±10% of estimated (${line.estimatedWeightGrams}g: ${minW}–${maxW}g). Re-pick or request Manager override.`
        );
      }

      const updatedOrder: HmOrder = {
        ...order,
        items: order.items.map((l) =>
          l.lineId === lineId
            ? {
                ...l,
                actualWeightGrams,
                weightOverrideBy: overrideAllowed ? actor.name : undefined,
                itemStatus: "weight_adjusted",
              }
            : l
        ),
        updatedAt: nowIso,
      };
      return commit(
        (prev) => ({ orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)) }),
        { before: String(line.estimatedWeightGrams), after: String(actualWeightGrams) },
        updatedOrder,
        `Weight ${actualWeightGrams}g recorded for ${line.name}.`
      );
    }

    if (action === "report_shortage") {
      const lineId = String(payload.lineId ?? "");
      const foundQty = Number(payload.foundQty ?? 0);
      const shortReason = reason?.trim() || String(payload.shortReason ?? "").trim();
      if (!shortReason) return fail("VALIDATION_ERROR", "Shortage reason is required (not at location / damaged / expired / other).");
      const line = order.items.find((l) => l.lineId === lineId);
      if (!line) return fail("NOT_FOUND", "Order line not found.");
      if (foundQty < 0 || foundQty >= line.qtyOrdered) {
        return fail("VALIDATION_ERROR", `Found quantity must be between 0 and ${line.qtyOrdered - 1}.`);
      }

      const shortQty = line.qtyOrdered - foundQty;
      const excId = nextId("EXC");
      const updatedOrder: HmOrder = {
        ...order,
        status: "exception",
        updatedAt: nowIso,
        items: order.items.map((l) =>
          l.lineId === lineId
            ? {
                ...l,
                pickedQty: foundQty,
                shortQty,
                shortReason,
                itemStatus: "short_picked",
              }
            : l
        ),
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "exception", at: nowIso, by: actor.name, role: actor.role, note: `Shortage on ${line.name}: ${shortQty} short (${shortReason})` },
        ],
      };

      const newExc: HmException = {
        id: excId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        type: shortReason.toLowerCase().includes("damage") ? "damage" : "shortage",
        stage: "picking",
        raisedBy: actor.id,
        status: "open",
        description: `${line.name} short by ${shortQty} unit(s): ${shortReason}`,
        createdAt: nowIso,
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          pickingTasks: prev.pickingTasks.map((t) => (t.id === task.id ? { ...t, status: "blocked" } : t)),
          exceptions: [newExc, ...prev.exceptions],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "warehouse_manager",
              type: "critical",
              message: `Picking shortage on ${order.id}: ${line.name} (${shortQty} short). Resolve before packing.`,
              link: "/warehouse/exceptions",
              read: false,
              at: nowIso,
            },
            {
              id: nextId("NTF"),
              targetRole: "operations_manager",
              type: "warning",
              message: `Order ${order.id} held in picking shortage (${line.name}).`,
              link: "/portal/exceptions",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "picking", after: "exception", note: shortReason },
        newExc,
        `Shortage reported (${shortQty} unit(s)). Order paused for Warehouse Manager resolution.`
      );
    }

    if (action === "complete") {
      if (task.status !== "in_progress") {
        return fail("INVALID_STATE", "Start picking before completing task.");
      }
      // Every active line must be picked/scanned (or already cancelled/short resolved by Manager)
      const unresolvedShortage = s.exceptions.some((e) => e.orderId === order.id && e.status === "open");
      if (unresolvedShortage || order.items.some((l) => l.itemStatus === "short_picked" || l.itemStatus === "damaged")) {
        return fail("VALIDATION_ERROR", "Unresolved shortage/damage exists — Warehouse Manager must resolve before packing.");
      }
      const unpicked = order.items.find((l) => l.itemStatus !== "cancelled" && !l.scannedAtPick);
      if (unpicked) {
        return fail("VALIDATION_ERROR", `Scan barcode for ${unpicked.name} before completing picking.`);
      }
      const unweighed = order.items.find((l) => l.itemStatus !== "cancelled" && l.soldByWeight && !l.actualWeightGrams);
      if (unweighed) {
        return fail("VALIDATION_ERROR", `Enter actual weight for sold-by-weight item ${unweighed.name}.`);
      }

      // Move stock: reserved -> picked for pickedQty
      const movs: HmStockMovement[] = [];
      const nextStock = s.stock.map((rec) => {
        const line = order.items.find(
          (l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId && l.itemStatus !== "cancelled"
        );
        if (!line) return rec;
        const qty = line.pickedQty;
        const fromRes = Math.min(rec.reserved, line.qtyOrdered);
        movs.push({
          id: nextId("MOV"),
          sku: rec.sku,
          warehouseId: rec.warehouseId,
          qty,
          fromState: "reserved",
          toState: "picked",
          reason: "picked",
          reference: order.id,
          by: actor.id,
          at: nowIso,
        });
        return {
          ...rec,
          reserved: rec.reserved - fromRes,
          picked: rec.picked + qty,
        };
      });

      const packTaskId = nextId("PAK");
      const newPackTask: HmPackingTask = {
        id: packTaskId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        assignedTo: order.assignedPackerId,
        status: order.assignedPackerId ? "assigned" : "unassigned",
        createdAt: nowIso,
      };

      const updatedOrder: HmOrder = {
        ...order,
        status: "picked",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "picked", at: nowIso, by: actor.name, role: actor.role },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          payments:
            order.paymentMethod === "cod"
              ? prev.payments.map((p) =>
                  p.orderId === order.id ? { ...p, status: "successful" as const, updatedAt: nowIso } : p
                )
              : prev.payments,
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          pickingTasks: prev.pickingTasks.map((t) =>
            t.id === task.id
              ? { ...t, status: "completed", completedAt: nowIso, completedBy: actor.name }
              : t
          ),
          packingTasks: [...prev.packingTasks.filter((t) => t.orderId !== order.id), newPackTask],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "packer",
              targetUser: order.assignedPackerId,
              type: "action",
              message: `Order ${order.id} picked and ready for packing.`,
              link: "/warehouse/worker/packer/tasks",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "picked" },
        updatedOrder,
        `Picking completed for ${order.id}. Sent to packing queue.`
      );
    }
  }

  /* ═══════════════════════════ PACKING ACTIONS ═══════════════════════════ */
  if (entity === "packing_task") {
    const task = s.packingTasks.find((t) => t.id === id || t.orderId === id);
    if (!task) return fail("NOT_FOUND", `Packing task ${id} not found.`);
    const order = s.orders.find((o) => o.id === task.orderId);
    if (!order) return fail("NOT_FOUND", `Order ${task.orderId} not found.`);

    const canAccess =
      isStaffRoleAllowed(actor, ["warehouse_manager"]) ||
      (actor.role === "packer" && (task.assignedTo === actor.id || (!task.assignedTo && s.settings.allowWorkerSelfClaim)));
    if (!canAccess) {
      return fail("FORBIDDEN", "Not assigned to you.");
    }
    if (task.status === "completed") {
      return fail("CONFLICT", `Already completed by ${task.completedBy ?? "another packer"} at ${formatIst(task.completedAt ?? nowIso)}.`);
    }

    if (action === "start") {
      if (order.status !== "picked" && order.status !== "packing") {
        return fail("INVALID_STATE", `Order is not ready for packing (status: ${order.status}).`);
      }
      return commit(
        (prev) => ({
          packingTasks: prev.packingTasks.map((t) =>
            t.id === task.id ? { ...t, assignedTo: actor.id, status: "in_progress", startedAt: nowIso } : t
          ),
          orders: prev.orders.map((o) =>
            o.id === order.id
              ? {
                  ...o,
                  status: "packing",
                  updatedAt: nowIso,
                  statusHistory: [...o.statusHistory, { from: o.status, to: "packing", at: nowIso, by: actor.name, role: actor.role }],
                }
              : o
          ),
        }),
        { before: task.status, after: "in_progress" },
        { ...task, status: "in_progress" }
      );
    }

    if (action === "scan_item") {
      if (task.status !== "in_progress") return fail("INVALID_STATE", "Start packing before scanning items.");
      const barcode = String(payload.barcode ?? "").trim().toUpperCase();
      const line = order.items.find((l) => l.itemStatus !== "cancelled" && l.barcode.toUpperCase() === barcode);
      if (!line) {
        return fail("VALIDATION_ERROR", `Unknown item (${barcode}) — not in order ${order.id}.`);
      }
      if (line.scannedAtPackQty >= line.pickedQty) {
        return fail("VALIDATION_ERROR", `All ${line.pickedQty} unit(s) of ${line.name} are already scanned at packing.`);
      }
      const updatedOrder: HmOrder = {
        ...order,
        items: order.items.map((l) =>
          l.lineId === line.lineId ? { ...l, scannedAtPackQty: l.scannedAtPackQty + 1 } : l
        ),
        updatedAt: nowIso,
      };
      return commit(
        (prev) => ({ orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)) }),
        { before: String(line.scannedAtPackQty), after: String(line.scannedAtPackQty + 1) },
        updatedOrder,
        `Verified ${line.name} (${line.scannedAtPackQty + 1}/${line.pickedQty}).`
      );
    }

    if (action === "create_package") {
      if (task.status !== "in_progress") return fail("INVALID_STATE", "Start packing first.");
      const existing = s.packages.filter((p) => p.orderId === order.id);
      const seq = existing.length + 1;
      const pkgId = `${order.id}-P${seq}`;
      const newPkg: HmPackage = {
        id: pkgId,
        orderId: order.id,
        sequence: seq,
        itemLineIds: [],
        packagingType: (payload.packagingType as HmPackage["packagingType"]) ?? "Box M",
        weightKg: Number(payload.weightKg ?? 1),
        checklist: buildPackageChecklist(order),
        labelPrinted: false,
        sealed: false,
      };
      return commit(
        (prev) => ({ packages: [...prev.packages, newPkg] }),
        { before: "0", after: pkgId },
        newPkg,
        `Package ${pkgId} created.`
      );
    }

    if (action === "assign_item") {
      const packageId = String(payload.packageId ?? "");
      const lineId = String(payload.lineId ?? "");
      const pkg = s.packages.find((p) => p.id === packageId && p.orderId === order.id);
      if (!pkg) return fail("NOT_FOUND", `Package ${packageId} not found.`);
      return commit(
        (prev) => ({
          packages: prev.packages.map((p) =>
            p.orderId === order.id
              ? {
                  ...p,
                  itemLineIds:
                    p.id === packageId
                      ? Array.from(new Set([...p.itemLineIds, lineId]))
                      : p.itemLineIds.filter((x) => x !== lineId),
                }
              : p
          ),
          orders: prev.orders.map((o) =>
            o.id === order.id
              ? { ...o, items: o.items.map((l) => (l.lineId === lineId ? { ...l, packageId } : l)) }
              : o
          ),
        }),
        { before: "", after: `${lineId}->${packageId}` },
        { packageId, lineId }
      );
    }

    if (action === "toggle_checklist") {
      const packageId = String(payload.packageId ?? "");
      const checkId = String(payload.checkId ?? "");
      const pkg = s.packages.find((p) => p.id === packageId && p.orderId === order.id);
      if (!pkg) return fail("NOT_FOUND", `Package ${packageId} not found.`);
      return commit(
        (prev) => ({
          packages: prev.packages.map((p) =>
            p.id === packageId
              ? {
                  ...p,
                  checklist: p.checklist.map((c) => (c.id === checkId ? { ...c, checked: !c.checked } : c)),
                }
              : p
          ),
        }),
        undefined,
        { packageId, checkId }
      );
    }

    if (action === "update_package_meta") {
      const packageId = String(payload.packageId ?? "");
      const pkg = s.packages.find((p) => p.id === packageId && p.orderId === order.id);
      if (!pkg) return fail("NOT_FOUND", `Package ${packageId} not found.`);
      return commit(
        (prev) => ({
          packages: prev.packages.map((p) =>
            p.id === packageId
              ? {
                  ...p,
                  packagingType: (payload.packagingType as HmPackage["packagingType"]) ?? p.packagingType,
                  weightKg: typeof payload.weightKg === "number" ? payload.weightKg : p.weightKg,
                }
              : p
          ),
        }),
        undefined,
        pkg
      );
    }

    if (action === "print_label") {
      const packageId = String(payload.packageId ?? "");
      const pkg = s.packages.find((p) => p.id === packageId && p.orderId === order.id);
      if (!pkg) return fail("NOT_FOUND", `Package ${packageId} not found.`);
      return commit(
        (prev) => ({
          packages: prev.packages.map((p) =>
            p.id === packageId ? { ...p, labelPrinted: true, labelPrintedAt: nowIso } : p
          ),
        }),
        { before: String(pkg.labelPrinted), after: "true" },
        { packageId },
        `Label printed for ${packageId}.`
      );
    }

    if (action === "send_back") {
      const sendReason = reason?.trim() || "";
      if (!sendReason) return fail("VALIDATION_ERROR", "Send-back reason is required.");
      const excId = nextId("EXC");
      const newExc: HmException = {
        id: excId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        type: "pack_send_back",
        stage: "packing",
        raisedBy: actor.id,
        status: "open",
        description: sendReason,
        createdAt: nowIso,
      };
      const updatedOrder: HmOrder = {
        ...order,
        status: "sent_back",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "sent_back", at: nowIso, by: actor.name, role: actor.role, note: sendReason },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          packingTasks: prev.packingTasks.map((t) =>
            t.id === task.id ? { ...t, status: "sent_back", sendBackReason: sendReason } : t
          ),
          exceptions: [newExc, ...prev.exceptions],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "warehouse_manager",
              type: "critical",
              message: `Packer sent back ${order.id}: ${sendReason}`,
              link: "/warehouse/exceptions",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "sent_back", note: sendReason },
        newExc,
        `Order ${order.id} sent back to Warehouse Manager.`
      );
    }

    if (action === "complete") {
      if (task.status !== "in_progress") return fail("INVALID_STATE", "Start packing before completing.");
      const expectedLines = order.items.filter((l) => l.itemStatus !== "cancelled");
      const unscanned = expectedLines.find((l) => l.scannedAtPackQty < l.pickedQty);
      if (unscanned) {
        return fail("VALIDATION_ERROR", `Scan all units of ${unscanned.name} (${unscanned.scannedAtPackQty}/${unscanned.pickedQty}) before completing.`);
      }
      const orderPkgs = s.packages.filter((p) => p.orderId === order.id);
      if (!orderPkgs.length) {
        return fail("VALIDATION_ERROR", "Create at least one package before completing packing.");
      }
      const unassigned = expectedLines.find((l) => !l.packageId || !orderPkgs.some((p) => p.id === l.packageId));
      if (unassigned) {
        return fail("VALIDATION_ERROR", `Assign ${unassigned.name} to a package before completing.`);
      }
      const untickedPkg = orderPkgs.find((p) => p.checklist.some((c) => !c.checked));
      if (untickedPkg) {
        return fail("VALIDATION_ERROR", `Complete all checklist items on ${untickedPkg.id}.`);
      }
      const unprintedPkg = orderPkgs.find((p) => !p.labelPrinted);
      if (unprintedPkg) {
        return fail("VALIDATION_ERROR", `Print shipping label for ${unprintedPkg.id} before completing.`);
      }

      // Move stock: picked -> packed
      const movs: HmStockMovement[] = [];
      const nextStock = s.stock.map((rec) => {
        const line = expectedLines.find(
          (l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId
        );
        if (!line) return rec;
        const qty = line.pickedQty;
        const fromPicked = Math.min(rec.picked, qty);
        movs.push({
          id: nextId("MOV"),
          sku: rec.sku,
          warehouseId: rec.warehouseId,
          qty,
          fromState: "picked",
          toState: "packed",
          reason: "packed",
          reference: order.id,
          by: actor.id,
          at: nowIso,
        });
        return {
          ...rec,
          picked: rec.picked - fromPicked,
          packed: rec.packed + qty,
        };
      });

      // Sold-by-weight recalculation (G5 #8)
      let itemsRecalcTotal = 0;
      const updatedItems = order.items.map((l) => {
        if (l.itemStatus === "cancelled") return l;
        if (l.soldByWeight && l.actualWeightGrams && l.estimatedWeightGrams && l.estimatedWeightGrams > 0) {
          const adjustedTotal = Math.round((l.lineTotal * l.actualWeightGrams) / l.estimatedWeightGrams);
          itemsRecalcTotal += adjustedTotal;
          return { ...l, lineTotal: adjustedTotal };
        }
        itemsRecalcTotal += l.lineTotal;
        return l;
      });
      const weightDiffItems = order.amounts.itemsTotal - itemsRecalcTotal;
      let finalPayable = order.amounts.payable;
      const newRefunds: HmRefund[] = [];
      const extraNotifs: HmNotification[] = [];
      let nextWallets = { ...s.wallets };

      if (weightDiffItems > 0) {
        finalPayable = Math.max(0, order.amounts.payable - weightDiffItems);
        if (order.paymentMethod !== "cod" && order.paymentStatus === "successful") {
          const rfId = nextId("REF");
          newRefunds.push({
            id: rfId,
            orderId: order.id,
            source: "weight_adjustment",
            amount: weightDiffItems,
            method: order.paymentMethod,
            status: "requested",
            reason: `Actual weight lower than estimated weight (₹${weightDiffItems} difference)`,
            createdAt: nowIso,
          });
          nextWallets[order.customerId] = (nextWallets[order.customerId] ?? 0) + weightDiffItems;
          extraNotifs.push({
            id: nextId("NTF"),
            targetUser: order.customerId,
            targetRole: "all",
            type: "info",
            message: `Weight adjustment on ${order.id}: ₹${weightDiffItems} credit / refund initiated.`,
            link: `/orders/${order.id}`,
            read: false,
            at: nowIso,
          });
        } else if (order.paymentMethod === "cod") {
          extraNotifs.push({
            id: nextId("NTF"),
            targetUser: order.customerId,
            targetRole: "all",
            type: "info",
            message: `Actual weight recalculated for COD order ${order.id}: payable updated to ₹${finalPayable}.`,
            link: `/orders/${order.id}`,
            read: false,
            at: nowIso,
          });
        }
      }

      const qcId = nextId("QC");
      const newQcTask: HmQcTask = {
        id: qcId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        assignedTo: order.assignedQcId,
        status: order.assignedQcId ? "assigned" : "pending",
        checklist: buildQcChecklist(order),
        createdAt: nowIso,
      };

      const updatedOrder: HmOrder = {
        ...order,
        items: updatedItems,
        amounts: { ...order.amounts, finalPayable },
        status: "qc_pending",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "packed", at: nowIso, by: actor.name, role: actor.role },
          { from: "packed", to: "qc_pending", at: nowIso, by: actor.name, role: actor.role },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          payments:
            order.paymentMethod === "cod"
              ? prev.payments.map((p) =>
                  p.orderId === order.id ? { ...p, status: "successful" as const, updatedAt: nowIso } : p
                )
              : prev.payments,
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          packingTasks: prev.packingTasks.map((t) =>
            t.id === task.id ? { ...t, status: "completed", completedAt: nowIso, completedBy: actor.name } : t
          ),
          packages: prev.packages.map((p) => (p.orderId === order.id ? { ...p, sealed: true, sealedAt: nowIso } : p)),
          qcTasks: [...prev.qcTasks, newQcTask],
          refunds: [...newRefunds, ...prev.refunds],
          wallets: nextWallets,
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "quality_checker",
              targetUser: order.assignedQcId,
              type: "action",
              message: `Order ${order.id} packed (${orderPkgs.length} package${orderPkgs.length > 1 ? "s" : ""}) and ready for QC.`,
              link: "/warehouse/worker/quality-checker/tasks",
              read: false,
              at: nowIso,
            },
            ...extraNotifs,
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "qc_pending" },
        updatedOrder,
        `Packing completed for ${order.id}. Queued for QC.`
      );
    }
  }

  /* ═══════════════════════════ QC ACTIONS ═══════════════════════════ */
  if (entity === "qc_task") {
    const task = s.qcTasks.find((t) => t.id === id || t.orderId === id);
    if (!task) return fail("NOT_FOUND", `QC task ${id} not found.`);
    const order = s.orders.find((o) => o.id === task.orderId);
    if (!order) return fail("NOT_FOUND", `Order ${task.orderId} not found.`);

    const canAccess =
      isStaffRoleAllowed(actor, ["warehouse_manager"]) ||
      (actor.role === "quality_checker" && (!task.assignedTo || task.assignedTo === actor.id || s.settings.allowWorkerSelfClaim));
    if (!canAccess) return fail("FORBIDDEN", "Not assigned to you.");
    if (task.status === "passed") {
      return fail("CONFLICT", `Already completed by ${task.completedBy ?? "QC"} at ${formatIst(task.completedAt ?? nowIso)}.`);
    }

    if (action === "toggle_checklist") {
      const checkId = String(payload.checkId ?? "");
      return commit(
        (prev) => ({
          qcTasks: prev.qcTasks.map((t) =>
            t.id === task.id
              ? { ...t, checklist: t.checklist.map((c) => (c.id === checkId ? { ...c, checked: !c.checked } : c)) }
              : t
          ),
        }),
        undefined,
        { id: task.id, checkId }
      );
    }

    if (action === "pass") {
      const unchecked = task.checklist.find((c) => !c.checked);
      if (unchecked) return fail("VALIDATION_ERROR", `Verify checklist item: "${unchecked.label}".`);
      const updatedOrder: HmOrder = {
        ...order,
        status: "ready_for_dispatch",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "qc_passed", at: nowIso, by: actor.name, role: actor.role },
          { from: "qc_passed", to: "ready_for_dispatch", at: nowIso, by: actor.name, role: actor.role },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          qcTasks: prev.qcTasks.map((t) =>
            t.id === task.id
              ? {
                  ...t,
                  status: "passed",
                  serialNumbers:
                    payload.serialNumbers && typeof payload.serialNumbers === "object"
                      ? (payload.serialNumbers as Record<string, string[]>)
                      : t.serialNumbers,
                  completedAt: nowIso,
                  completedBy: actor.name,
                  invoiceNo: t.invoiceNo ?? nextId("INV"),
                }
              : t
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "operations_manager",
              type: "action",
              message: `Order ${order.id} passed QC and is ready for delivery partner assignment.`,
              link: "/portal",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "ready_for_dispatch" },
        updatedOrder,
        `QC passed for ${order.id}. Ready for dispatch.`
      );
    }

    if (action === "fail" || action === "hold") {
      const qcReason = reason?.trim() || "";
      if (!qcReason) return fail("VALIDATION_ERROR", "Reason is required for QC fail / hold.");
      const targetOrderStatus: HmOrderStatus = action === "fail" ? "qc_failed" : "qc_hold";
      const targetQcStatus = action === "fail" ? "failed" : "hold";
      const excId = nextId("EXC");
      const newExc: HmException = {
        id: excId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        type: action === "fail" ? "qc_fail" : "qc_hold",
        stage: "qc",
        raisedBy: actor.id,
        status: "open",
        description: qcReason,
        createdAt: nowIso,
      };
      const updatedOrder: HmOrder = {
        ...order,
        status: targetOrderStatus,
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: targetOrderStatus, at: nowIso, by: actor.name, role: actor.role, note: qcReason },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          qcTasks: prev.qcTasks.map((t) =>
            t.id === task.id
              ? {
                  ...t,
                  status: targetQcStatus,
                  reason: qcReason,
                  evidencePhoto: typeof payload.photo === "string" ? payload.photo : undefined,
                  completedAt: nowIso,
                  completedBy: actor.name,
                  invoiceNo: t.invoiceNo ?? nextId("INV"),
                }
              : t
          ),
          packingTasks:
            action === "fail"
              ? prev.packingTasks.map((pt) =>
                  pt.orderId === order.id ? { ...pt, status: "in_progress", sendBackReason: qcReason } : pt
                )
              : prev.packingTasks,
          exceptions: [newExc, ...prev.exceptions],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "warehouse_manager",
              type: "critical",
              message: `QC ${action} on ${order.id}: ${qcReason}`,
              link: "/warehouse/exceptions",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: targetOrderStatus, note: qcReason },
        newExc,
        `QC ${action} recorded for ${order.id}. Dispatch blocked.`
      );
    }
  }

  /* ═══════════════════════════ EXCEPTION RESOLUTION ═══════════════════════════ */
  if (entity === "exception") {
    const exc = s.exceptions.find((e) => e.id === id);
    if (!exc) return fail("NOT_FOUND", `Exception ${id} not found.`);
    if (exc.status === "resolved") return fail("CONFLICT", `Exception already resolved by ${exc.resolvedBy}.`);
    if (!isStaffRoleAllowed(actor, ["warehouse_manager", "operations_manager"])) {
      return fail("FORBIDDEN", "Only Warehouse Manager or Operations Manager can resolve warehouse exceptions.");
    }
    const order = s.orders.find((o) => o.id === exc.orderId);
    if (!order) return fail("NOT_FOUND", `Order ${exc.orderId} not found.`);
    const mode = String(payload.resolutionType ?? "repick");
    const resNote = reason?.trim() || String(payload.note ?? mode);

    if (exc.stage === "qc") {
      const prevQc = s.qcTasks.find((q) => q.orderId === order.id && (q.status === "failed" || q.status === "hold"));
      const nextQcId = nextId("QC");
      const newQc: HmQcTask = {
        id: nextQcId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        assignedTo: order.assignedQcId,
        status: order.assignedQcId ? "assigned" : "pending",
        checklist: buildQcChecklist(order),
        linkedPriorQcId: prevQc?.id,
        createdAt: nowIso,
      };
      const updatedOrder: HmOrder = {
        ...order,
        status: "qc_pending",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "qc_pending", at: nowIso, by: actor.name, role: actor.role, note: `Resolved & queued for re-inspection: ${resNote}` },
        ],
      };
      return commit(
        (prev) => ({
          exceptions: prev.exceptions.map((e) =>
            e.id === exc.id ? { ...e, status: "resolved", resolution: resNote, resolvedBy: actor.name, resolvedAt: nowIso } : e
          ),
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          qcTasks: [...prev.qcTasks, newQc],
        }),
        { before: exc.stage, after: "qc_pending", note: resNote },
        updatedOrder,
        `QC exception resolved; ${order.id} returned to QC queue.`
      );
    }

    // Picking / Packing send_back resolution
    if (mode === "partial_cancel") {
      // Cancel short lines & create prepaid refund if applicable; return order to picking/packing
      const shortLines = order.items.filter((l) => l.itemStatus === "short_picked" || l.itemStatus === "damaged");
      const refundAmt = shortLines.reduce((sum, l) => sum + (l.shortQty / l.qtyOrdered) * l.lineTotal, 0);
      const roundedRefund = Math.round(refundAmt);
      const nextItems = order.items.map((l) =>
        l.itemStatus === "short_picked" || l.itemStatus === "damaged"
          ? {
              ...l,
              qtyOrdered: l.pickedQty,
              lineTotal: l.pickedQty * l.unitPrice,
              itemStatus: l.pickedQty > 0 ? ("weight_adjusted" as const) : ("cancelled" as const),
              scannedAtPick: l.pickedQty > 0,
            }
          : l
      );
      const activeExist = nextItems.some((l) => l.itemStatus !== "cancelled" && l.qtyOrdered > 0);
      if (!activeExist) {
        return fail("VALIDATION_ERROR", "No active lines left — cancel the entire order instead.");
      }

      const newRefunds: HmRefund[] = [];
      if (roundedRefund > 0 && order.paymentMethod !== "cod" && order.paymentStatus === "successful") {
        newRefunds.push({
          id: nextId("REF"),
          orderId: order.id,
          source: "shortage",
          amount: roundedRefund,
          method: order.paymentMethod,
          status: "requested",
          reason: `Partial cancel due to shortage: ${resNote}`,
          createdAt: nowIso,
        });
      }

      const updatedOrder: HmOrder = {
        ...order,
        items: nextItems,
        amounts: {
          ...order.amounts,
          finalPayable: Math.max(0, order.amounts.finalPayable - roundedRefund),
        },
        status: "picking",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "picking", at: nowIso, by: actor.name, role: actor.role, note: `Resolved partial shortage: ${resNote}` },
        ],
      };

      return commit(
        (prev) => ({
          exceptions: prev.exceptions.map((e) =>
            e.id === exc.id ? { ...e, status: "resolved", resolution: resNote, resolvedBy: actor.name, resolvedAt: nowIso } : e
          ),
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          pickingTasks: prev.pickingTasks.map((t) => (t.orderId === order.id ? { ...t, status: "in_progress" } : t)),
          refunds: [...newRefunds, ...prev.refunds],
          notifications: [
            {
              id: nextId("NTF"),
              targetUser: order.customerId,
              targetRole: "all",
              type: "info",
              message: `Unavailable quantity removed from ${order.id}${roundedRefund > 0 ? ` (₹${roundedRefund} refund initiated)` : ""}.`,
              link: `/orders/${order.id}`,
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: exc.stage, after: "resolved_partial", note: resNote },
        updatedOrder,
        `Shortage resolved; ${order.id} resumed.`
      );
    }

    // Default: repick / replace from stock
    const updatedOrder: HmOrder = {
      ...order,
      items: order.items.map((l) =>
        l.itemStatus === "short_picked" || l.itemStatus === "damaged"
          ? { ...l, shortQty: 0, pickedQty: l.qtyOrdered, scannedAtPick: false, itemStatus: "normal" }
          : l
      ),
      status: "picking",
      updatedAt: nowIso,
      statusHistory: [
        ...order.statusHistory,
        { from: order.status, to: "picking", at: nowIso, by: actor.name, role: actor.role, note: `Re-pick assigned: ${resNote}` },
      ],
    };
    return commit(
      (prev) => ({
        exceptions: prev.exceptions.map((e) =>
          e.id === exc.id ? { ...e, status: "resolved", resolution: resNote, resolvedBy: actor.name, resolvedAt: nowIso } : e
        ),
        orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
        pickingTasks: prev.pickingTasks.map((t) => (t.orderId === order.id ? { ...t, status: "in_progress" } : t)),
        packingTasks: prev.packingTasks.map((t) => (t.orderId === order.id && t.status === "sent_back" ? { ...t, status: "in_progress" } : t)),
      }),
      { before: exc.stage, after: "picking", note: resNote },
      updatedOrder,
      `Exception resolved; ${order.id} re-queued for picking.`
    );
  }

  /* ═══════════════════════════ DELIVERY PARTNER ACTIONS ═══════════════════════════ */
  if (entity === "delivery") {
    const assignment = s.deliveryAssignments.find((d) => d.id === id || d.orderId === id);
    if (!assignment) return fail("NOT_FOUND", `Delivery assignment ${id} not found.`);
    const order = s.orders.find((o) => o.id === assignment.orderId);
    if (!order) return fail("NOT_FOUND", `Order ${assignment.orderId} not found.`);

    if (!isStaffRoleAllowed(actor, ["delivery_partner", "operations_manager"]) || (actor.role === "delivery_partner" && assignment.partnerId !== actor.id)) {
      return fail("FORBIDDEN", "Delivery partners can act only on their own assignments.");
    }

    if (action === "accept") {
      return commit(
        (prev) => ({
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id ? { ...d, status: "accepted", updatedAt: nowIso } : d
          ),
        }),
        { before: assignment.status, after: "accepted" },
        assignment,
        `Accepted delivery ${order.id}.`
      );
    }

    if (action === "reject") {
      const rejReason = reason?.trim() || "";
      if (!rejReason) return fail("VALIDATION_ERROR", "Rejection reason is required.");
      const updatedOrder: HmOrder = {
        ...order,
        status: "ready_for_dispatch",
        assignedPartnerId: undefined,
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "ready_for_dispatch", at: nowIso, by: actor.name, role: actor.role, note: `Partner rejected: ${rejReason}` },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id ? { ...d, status: "rejected", rejectReason: rejReason, updatedAt: nowIso } : d
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "operations_manager",
              type: "warning",
              message: `Partner ${actor.name} rejected ${order.id}: ${rejReason}. Reassign needed.`,
              link: "/portal",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: assignment.status, after: "rejected", note: rejReason },
        updatedOrder,
        `Delivery rejected and returned to Operations.`
      );
    }

    if (action === "start_delivery") {
      if (order.status !== "handed_over" && order.status !== "reattempt_scheduled") {
        return fail("INVALID_STATE", `Warehouse must confirm package handover before starting delivery (current: ${order.status}).`);
      }
      const deliveryCode = generateDeliveryCode();
      const updatedOrder: HmOrder = {
        ...order,
        status: "out_for_delivery",
        deliveryCode,
        deliveryCodeAttempts: 0,
        deliveryCodeLocked: false,
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "out_for_delivery", at: nowIso, by: actor.name, role: actor.role, note: "Delivery started with customer OTP code" },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id ? { ...d, status: "out_for_delivery", updatedAt: nowIso } : d
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetUser: order.customerId,
              targetRole: "all",
              type: "info",
              message: `Your order ${order.id} is out for delivery! Your 4-digit delivery code is visible on the order page.`,
              link: `/orders/${order.id}`,
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "out_for_delivery" },
        updatedOrder,
        `Order ${order.id} is now Out for delivery.`
      );
    }

    if (action === "verify_and_deliver") {
      if (order.status !== "out_for_delivery") {
        return fail("INVALID_STATE", "Order must be Out for delivery to verify code.");
      }
      if (order.deliveryCodeLocked) {
        return fail("VALIDATION_ERROR", "Delivery code locked after 5 failed attempts. Contact Operations.");
      }
      const codeEntered = String(payload.code ?? "").trim();
      if (codeEntered !== order.deliveryCode) {
        const nextAttempts = order.deliveryCodeAttempts + 1;
        const locked = nextAttempts >= 5;
        const extraNotifs: HmNotification[] = locked
          ? [
              {
                id: nextId("NTF"),
                targetRole: "operations_manager",
                type: "critical",
                message: `Delivery code locked for ${order.id} after 5 wrong attempts by ${actor.name}.`,
                link: "/portal/exceptions",
                read: false,
                at: nowIso,
              },
            ]
          : [];
        commit(
          (prev) => ({
            orders: prev.orders.map((o) =>
              o.id === order.id ? { ...o, deliveryCodeAttempts: nextAttempts, deliveryCodeLocked: locked } : o
            ),
            deliveryAssignments: prev.deliveryAssignments.map((d) =>
              d.id === assignment.id
                ? {
                    ...d,
                    attempts: [...d.attempts, { at: nowIso, status: "wrong_code", codeEntered }],
                    updatedAt: nowIso,
                  }
                : d
            ),
            notifications: [...extraNotifs, ...prev.notifications],
          }),
          { before: String(order.deliveryCodeAttempts), after: String(nextAttempts), note: "Invalid delivery code" }
        );
        return fail(
          "VALIDATION_ERROR",
          locked
            ? "Maximum 5 failed code attempts reached — delivery locked and Operations notified."
            : `Incorrect delivery code (${5 - nextAttempts} attempt${5 - nextAttempts === 1 ? "" : "s"} remaining).`
        );
      }

      // If COD, validate collection amount & reason for difference
      let nextCodCols: HmCodCollection[] = [];
      let nextPayStatus = order.paymentStatus;
      if (order.paymentMethod === "cod") {
        const expected = order.amounts.finalPayable;
        const collected = payload.cashCollected !== undefined ? Math.round(Number(payload.cashCollected)) : expected;
        const diff = collected - expected;
        const diffReason = typeof payload.codDifferenceReason === "string" ? payload.codDifferenceReason.trim() : "";
        if (diff !== 0 && !diffReason) {
          return fail("VALIDATION_ERROR", `COD variance (₹${diff}) requires a reason.`);
        }
        nextCodCols = [
          {
            id: nextId("COD"),
            orderId: order.id,
            partnerId: assignment.partnerId,
            expected,
            collected,
            difference: diff,
            reason: diffReason || undefined,
            at: nowIso,
            status: diff !== 0 ? "mismatch" : "recorded",
          },
        ];
        nextPayStatus = "successful";
      }

      // Move stock: packed -> sold (decrement onHand and packed)
      const movs: HmStockMovement[] = [];
      const nextStock = s.stock.map((rec) => {
        const line = order.items.find(
          (l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId && l.itemStatus !== "cancelled"
        );
        if (!line) return rec;
        const qty = line.pickedQty || line.qtyOrdered;
        const fromPacked = Math.min(rec.packed, qty);
        movs.push({
          id: nextId("MOV"),
          sku: rec.sku,
          warehouseId: rec.warehouseId,
          qty: -qty,
          fromState: "packed",
          toState: "sold",
          reason: "dispatched",
          reference: order.id,
          by: actor.id,
          at: nowIso,
        });
        return {
          ...rec,
          onHand: Math.max(0, rec.onHand - qty),
          packed: rec.packed - fromPacked,
        };
      });

      const updatedOrder: HmOrder = {
        ...order,
        status: "delivered",
        paymentStatus: nextPayStatus,
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "delivered", at: nowIso, by: actor.name, role: actor.role, note: "Verified 4-digit delivery code" },
        ],
      };

      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          payments: prev.payments.map((p) =>
            p.orderId === order.id && order.paymentMethod === "cod" ? { ...p, status: "successful", updatedAt: nowIso } : p
          ),
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          codCollections: [...nextCodCols, ...prev.codCollections],
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id
              ? {
                  ...d,
                  status: "delivered",
                  proof: {
                    deliveredAt: nowIso,
                    partnerId: actor.id,
                    partnerName: actor.name,
                    photoRef: typeof payload.photoRef === "string" ? payload.photoRef : `POD-${order.id}`,
                  },
                  updatedAt: nowIso,
                }
              : d
          ),
        }),
        { before: "out_for_delivery", after: "delivered" },
        updatedOrder,
        `Order ${order.id} marked Delivered.`
      );
    }

    if (action === "fail_delivery") {
      const failReason = reason?.trim() || "";
      if (!failReason) return fail("VALIDATION_ERROR", "Failure reason is required.");
      const excId = nextId("EXC");
      const newExc: HmException = {
        id: excId,
        orderId: order.id,
        warehouseId: order.warehouseId,
        type: "delivery_failed",
        stage: "delivery",
        raisedBy: actor.id,
        status: "open",
        description: failReason,
        createdAt: nowIso,
      };
      const updatedOrder: HmOrder = {
        ...order,
        status: "delivery_failed",
        updatedAt: nowIso,
        statusHistory: [
          ...order.statusHistory,
          { from: order.status, to: "delivery_failed", at: nowIso, by: actor.name, role: actor.role, note: failReason },
        ],
      };
      return commit(
        (prev) => ({
          orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
          deliveryAssignments: prev.deliveryAssignments.map((d) =>
            d.id === assignment.id
              ? {
                  ...d,
                  status: "failed",
                  failureReason: failReason,
                  attempts: [...d.attempts, { at: nowIso, status: "failed", reason: failReason }],
                  updatedAt: nowIso,
                }
              : d
          ),
          exceptions: [newExc, ...prev.exceptions],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "operations_manager",
              type: "warning",
              message: `Delivery failed for ${order.id}: ${failReason}. Schedule reattempt or return to warehouse.`,
              link: "/portal/exceptions",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: order.status, after: "delivery_failed", note: failReason },
        updatedOrder,
        `Delivery failure recorded for ${order.id}.`
      );
    }
  }

  /* ═══════════════════════════ INVENTORY ACTIONS ═══════════════════════════ */
  if (entity === "inventory") {
    const rec = s.stock.find((r) => r.sku === id && (!payload.warehouseId || r.warehouseId === payload.warehouseId)) ?? s.stock.find((r) => `${r.productId}:${r.variantKey}:${r.warehouseId}` === id);
    if (action === "receive_goods") {
      if (!isStaffRoleAllowed(actor, ["inventory_officer", "warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Inventory Officer or Warehouse Manager can receive goods.");
      }
      if (!rec) return fail("NOT_FOUND", `SKU ${id} not found.`);
      const qty = Math.round(Number(payload.qty ?? 0));
      if (qty <= 0) return fail("VALIDATION_ERROR", "Received quantity must be greater than 0.");
      const mov: HmStockMovement = {
        id: nextId("MOV"),
        sku: rec.sku,
        warehouseId: rec.warehouseId,
        qty,
        fromState: "onHand",
        toState: "available",
        reason: "received",
        reference: String(payload.batchNo ?? "GRN"),
        by: actor.id,
        at: nowIso,
      };
      return commit(
        (prev) => ({
          stock: prev.stock.map((x) =>
            x.sku === rec.sku && x.warehouseId === rec.warehouseId
              ? {
                  ...x,
                  onHand: x.onHand + qty,
                  batchNo: typeof payload.batchNo === "string" ? payload.batchNo : x.batchNo,
                  expiryDate: typeof payload.expiryDate === "string" ? payload.expiryDate : x.expiryDate,
                }
              : x
          ),
          stockMovements: [mov, ...prev.stockMovements],
        }),
        { before: String(rec.onHand), after: String(rec.onHand + qty) },
        mov,
        `Received ${qty} unit(s) for ${rec.name}.`
      );
    }

    if (action === "request_adjustment") {
      if (!isStaffRoleAllowed(actor, ["inventory_officer", "warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Inventory Officer or Warehouse Manager can request stock adjustments.");
      }
      if (!rec) return fail("NOT_FOUND", `SKU ${id} not found.`);
      const qtyDelta = Math.round(Number(payload.qtyDelta ?? 0));
      const adjReason = reason?.trim() || "";
      if (!qtyDelta) return fail("VALIDATION_ERROR", "Adjustment delta cannot be 0.");
      if (!adjReason) return fail("VALIDATION_ERROR", "Adjustment reason is required.");
      const adj: HmStockAdjustment = {
        id: nextId("ADJ"),
        sku: rec.sku,
        warehouseId: rec.warehouseId,
        qtyDelta,
        reason: adjReason,
        status: "pending",
        requestedBy: actor.name,
        requestedAt: nowIso,
      };
      return commit(
        (prev) => ({
          stockAdjustments: [adj, ...prev.stockAdjustments],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "warehouse_manager",
              type: "action",
              message: `Stock adjustment ${adj.id} (${rec.sku} ${qtyDelta > 0 ? `+${qtyDelta}` : qtyDelta}) awaiting Manager approval.`,
              link: "/warehouse/inventory/adjustments",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "none", after: adj.id, note: adjReason },
        adj,
        `Adjustment ${adj.id} submitted for Manager approval.`
      );
    }

    if (action === "decide_adjustment") {
      if (!isStaffRoleAllowed(actor, ["warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Warehouse Manager can approve or reject stock adjustments.");
      }
      const adj = s.stockAdjustments.find((a) => a.id === id);
      if (!adj) return fail("NOT_FOUND", `Adjustment ${id} not found.`);
      if (adj.status !== "pending") return fail("CONFLICT", `Adjustment ${adj.id} already ${adj.status} by ${adj.decidedBy}.`);
      const approve = Boolean(payload.approve);
      const targetRec = s.stock.find((r) => r.sku === adj.sku && r.warehouseId === adj.warehouseId);
      const movs: HmStockMovement[] = [];
      let nextStock = s.stock;

      if (approve && targetRec) {
        const isDamaged = adj.reason.toLowerCase().includes("damage") || adj.reason.toLowerCase().includes("expir");
        if (adj.qtyDelta < 0 && availableOf(targetRec) + adj.qtyDelta < 0) {
          return fail("VALIDATION_ERROR", "Adjustment would make available stock negative.");
        }
        nextStock = s.stock.map((r) => {
          if (r.sku !== adj.sku || r.warehouseId !== adj.warehouseId) return r;
          if (isDamaged && adj.qtyDelta < 0) {
            return { ...r, damaged: r.damaged + Math.abs(adj.qtyDelta) };
          }
          return { ...r, onHand: Math.max(0, r.onHand + adj.qtyDelta) };
        });
        movs.push({
          id: nextId("MOV"),
          sku: adj.sku,
          warehouseId: adj.warehouseId,
          qty: adj.qtyDelta,
          fromState: "available",
          toState: isDamaged && adj.qtyDelta < 0 ? "damaged" : "onHand",
          reason: isDamaged && adj.qtyDelta < 0 ? "damaged" : "adjustment",
          reference: adj.id,
          by: actor.id,
          at: nowIso,
        });
      }

      return commit(
        (prev) => ({
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          stockAdjustments: prev.stockAdjustments.map((a) =>
            a.id === adj.id
              ? {
                  ...a,
                  status: approve ? "approved" : "rejected",
                  decidedBy: actor.name,
                  decidedAt: nowIso,
                  decisionNote: reason,
                }
              : a
          ),
        }),
        { before: "pending", after: approve ? "approved" : "rejected" },
        adj,
        `Adjustment ${adj.id} ${approve ? "approved" : "rejected"}.`
      );
    }
  }

  /* ═══════════════════════════ COD DEPOSIT & SETTLEMENT ═══════════════════════════ */
  if (entity === "cod_deposit") {
    if (action === "submit") {
      if (!isStaffRoleAllowed(actor, ["delivery_partner"])) {
        return fail("FORBIDDEN", "Only Delivery Partner can submit COD deposits.");
      }
      const orderIds = Array.isArray(payload.orderIds) ? (payload.orderIds as string[]) : [];
      const amount = Math.round(Number(payload.amount ?? 0));
      const reference = String(payload.reference ?? "").trim();
      if (!orderIds.length || !reference) return fail("VALIDATION_ERROR", "Select collected orders and enter deposit reference.");
      const depId = nextId("DEP");
      const dep: HmCodDeposit = {
        id: depId,
        partnerId: actor.id,
        amount,
        reference,
        orderIds,
        status: "submitted",
        submittedAt: nowIso,
      };
      return commit(
        (prev) => ({
          codDeposits: [dep, ...prev.codDeposits],
          codCollections: prev.codCollections.map((c) =>
            orderIds.includes(c.orderId) ? { ...c, status: "deposit_submitted", depositId: depId } : c
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "finance_executive",
              type: "action",
              message: `COD deposit ${depId} (₹${amount}) submitted by ${actor.name}. Ready for verification.`,
              link: "/portal/cod-settlement",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "none", after: "submitted" },
        dep,
        `COD deposit ${depId} submitted.`
      );
    }

    const dep = s.codDeposits.find((d) => d.id === id);
    if (!dep) return fail("NOT_FOUND", `COD deposit ${id} not found.`);

    if (action === "verify") {
      if (!isStaffRoleAllowed(actor, ["finance_executive", "finance_manager"])) {
        return fail("FORBIDDEN", "Only Finance staff can verify COD deposits.");
      }
      if (dep.status !== "submitted") return fail("CONFLICT", `Deposit ${dep.id} is already "${dep.status}".`);
      const linkedCols = s.codCollections.filter((c) => dep.orderIds.includes(c.orderId));
      const expectedTotal = linkedCols.reduce((sum, c) => sum + c.expected, 0);
      const matches = dep.amount === expectedTotal && linkedCols.every((c) => c.difference === 0);
      const nextStatus = matches ? "verified" : "mismatch";

      return commit(
        (prev) => ({
          codDeposits: prev.codDeposits.map((d) =>
            d.id === dep.id
              ? {
                  ...d,
                  status: nextStatus,
                  mismatchType: matches ? undefined : String(payload.mismatchType ?? "Amount variance"),
                  mismatchNote: matches ? undefined : reason ?? `Deposited ₹${dep.amount} vs expected ₹${expectedTotal}`,
                  verifiedBy: actor.name,
                  verifiedAt: nowIso,
                }
              : d
          ),
          codCollections: prev.codCollections.map((c) =>
            dep.orderIds.includes(c.orderId) ? { ...c, status: matches ? "verified" : "mismatch" } : c
          ),
        }),
        { before: dep.status, after: nextStatus },
        dep,
        matches ? `COD deposit ${dep.id} verified.` : `COD mismatch flagged on ${dep.id}.`
      );
    }

    if (action === "approve_settlement" || action === "resolve_mismatch") {
      if (!isStaffRoleAllowed(actor, ["finance_manager"])) {
        return fail("FORBIDDEN", "Only Finance Manager can approve COD settlement.");
      }
      if (dep.status === "settled") return fail("CONFLICT", `Deposit ${dep.id} is already settled by ${dep.approvedBy}.`);
      if (dep.status !== "verified" && dep.status !== "mismatch") {
        return fail("INVALID_STATE", `Verify COD deposit ${dep.id} before approving settlement.`);
      }
      return commit(
        (prev) => ({
          codDeposits: prev.codDeposits.map((d) =>
            d.id === dep.id ? { ...d, status: "settled", approvedBy: actor.name, approvedAt: nowIso } : d
          ),
          codCollections: prev.codCollections.map((c) =>
            dep.orderIds.includes(c.orderId) ? { ...c, status: "settled" } : c
          ),
        }),
        { before: dep.status, after: "settled", note: reason },
        dep,
        `COD deposit ${dep.id} settled.`
      );
    }
  }

  /* ═══════════════════════════ REFUNDS (Exec Review vs Manager Release) ═══════════════════════════ */
  if (entity === "refund") {
    const rf = s.refunds.find((r) => r.id === id);
    if (!rf) return fail("NOT_FOUND", `Refund ${id} not found.`);

    if (action === "review") {
      if (!isStaffRoleAllowed(actor, ["finance_executive", "finance_manager"])) {
        return fail("FORBIDDEN", "Only Finance team can review refunds.");
      }
      if (rf.status !== "requested") return fail("CONFLICT", `Refund ${rf.id} is already ${rf.status}.`);
      return commit(
        (prev) => ({
          refunds: prev.refunds.map((r) =>
            r.id === rf.id ? { ...r, status: "under_review", preparedBy: actor.name, preparedAt: nowIso } : r
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "finance_manager",
              type: "action",
              message: `Refund ${rf.id} (₹${rf.amount}) reviewed by ${actor.name} and ready for Manager approval.`,
              link: "/portal/refund-processing",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "requested", after: "under_review" },
        rf,
        `Refund ${rf.id} reviewed and queued for Finance Manager.`
      );
    }

    if (action === "approve") {
      if (!isStaffRoleAllowed(actor, ["finance_manager"])) {
        return fail("FORBIDDEN", "Only Finance Manager can approve refunds.");
      }
      if (!["requested", "under_review"].includes(rf.status)) {
        return fail("CONFLICT", `Refund ${rf.id} already ${rf.status}.`);
      }
      return commit(
        (prev) => ({
          refunds: prev.refunds.map((r) =>
            r.id === rf.id ? { ...r, status: "approved", approvedBy: actor.name, approvedAt: nowIso } : r
          ),
        }),
        { before: rf.status, after: "approved" },
        rf,
        `Refund ${rf.id} approved.`
      );
    }

    if (action === "reject") {
      if (!isStaffRoleAllowed(actor, ["finance_manager"])) {
        return fail("FORBIDDEN", "Only Finance Manager can reject refunds.");
      }
      const rejReason = reason?.trim() || "";
      if (!rejReason) return fail("VALIDATION_ERROR", "Rejection reason is required.");
      return commit(
        (prev) => ({
          refunds: prev.refunds.map((r) =>
            r.id === rf.id ? { ...r, status: "rejected", rejectedBy: actor.name, rejectedReason: rejReason } : r
          ),
        }),
        { before: rf.status, after: "rejected", note: rejReason },
        rf,
        `Refund ${rf.id} rejected.`
      );
    }

    if (action === "release") {
      if (!isStaffRoleAllowed(actor, ["finance_manager"])) {
        return fail("FORBIDDEN", "Finance Executive cannot release refunds — Finance Manager sign-off required.");
      }
      if (!["under_review", "approved", "requested"].includes(rf.status)) {
        return fail("CONFLICT", `Refund ${rf.id} is already "${rf.status}".`);
      }
      const order = s.orders.find((o) => o.id === rf.orderId);
      const isPartial = order ? rf.amount < order.amounts.finalPayable : false;
      const nextPayStatus = isPartial ? "partially_refunded" : "refunded";

      return commit(
        (prev) => ({
          refunds: prev.refunds.map((r) =>
            r.id === rf.id
              ? {
                  ...r,
                  status: "successful",
                  approvedBy: r.approvedBy ?? actor.name,
                  approvedAt: r.approvedAt ?? nowIso,
                  releasedBy: actor.name,
                  releasedAt: nowIso,
                }
              : r
          ),
          orders: prev.orders.map((o) => (o.id === rf.orderId ? { ...o, paymentStatus: nextPayStatus } : o)),
          payments: prev.payments.map((p) => (p.orderId === rf.orderId ? { ...p, status: nextPayStatus, updatedAt: nowIso } : p)),
          notifications: order
            ? [
                {
                  id: nextId("NTF"),
                  targetUser: order.customerId,
                  targetRole: "all",
                  type: "info",
                  message: `Refund ${rf.id} (₹${rf.amount}) released to your payment method.`,
                  link: `/orders/${order.id}`,
                  read: false,
                  at: nowIso,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        }),
        { before: rf.status, after: "successful" },
        rf,
        `Refund ${rf.id} (₹${rf.amount}) released.`
      );
    }
  }

  /* ═══════════════════════════ RETURNS FLOW (Customer -> Support -> Delivery -> QC -> Finance) ═══════════════════════════ */
  if (entity === "return") {
    if (action === "request") {
      const order = s.orders.find((o) => o.id === id);
      if (!order) return fail("NOT_FOUND", `Order ${id} not found.`);
      if (order.status !== "delivered") return fail("INVALID_STATE", "Returns can only be requested after delivery.");
      if (actor.role === "customer" && order.customerId !== actor.id) {
        return fail("FORBIDDEN", "Customers can only request returns on their own orders.");
      }
      const reqReason = reason?.trim() || "";
      if (!reqReason) return fail("VALIDATION_ERROR", "Return reason is required.");
      const lineIds = Array.isArray(payload.lineIds) ? (payload.lineIds as string[]) : order.items.map((l) => l.lineId);
      const selectedLines = order.items.filter((l) => lineIds.includes(l.lineId));
      // Validate return window
      const deliveredAt = order.statusHistory.find((h) => h.to === "delivered")?.at ?? order.updatedAt;
      const daysElapsed = (Date.now() - Date.parse(deliveredAt)) / (1000 * 3600 * 24);
      for (const l of selectedLines) {
        const p = getProductById(l.productId);
        if (p) {
          const pol = getReturnPolicy(p);
          if (pol.windowDays <= 0 || daysElapsed > pol.windowDays) {
            return fail("VALIDATION_ERROR", `Return window (${pol.windowDays} days) expired or non-returnable for ${p.name}.`);
          }
        }
      }
      const amount = selectedLines.reduce((sum, l) => sum + l.lineTotal, 0);
      const retId = nextId("RET");
      const newRet: HmReturn = {
        id: retId,
        orderId: order.id,
        lineIds,
        customerId: order.customerId,
        reason: reqReason,
        evidence: typeof payload.evidence === "string" ? payload.evidence : undefined,
        status: "requested",
        amount,
        createdAt: nowIso,
      };
      return commit(
        (prev) => ({
          returns: [newRet, ...prev.returns],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "support_agent",
              type: "action",
              message: `Return request ${retId} submitted for delivered order ${order.id}.`,
              link: "/portal/returns-refunds",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "none", after: "requested", note: reqReason },
        newRet,
        `Return ${retId} requested.`
      );
    }

    const ret = s.returns.find((r) => r.id === id);
    if (!ret) return fail("NOT_FOUND", `Return ${id} not found.`);

    if (action === "decide") {
      if (!isStaffRoleAllowed(actor, ["support_agent", "support_lead"])) {
        return fail("FORBIDDEN", "Only Support can approve or reject returns.");
      }
      if (ret.status !== "requested") return fail("CONFLICT", `Return ${ret.id} already "${ret.status}".`);
      const approve = Boolean(payload.approve);
      if (!approve && !reason?.trim()) return fail("VALIDATION_ERROR", "Rejection reason is required.");
      const nextStatus = approve ? "approved" : "rejected";
      return commit(
        (prev) => ({
          returns: prev.returns.map((r) =>
            r.id === ret.id
              ? { ...r, status: nextStatus, decidedBy: actor.name, decidedAt: nowIso, decisionNote: reason }
              : r
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: approve ? "operations_manager" : "all",
              targetUser: approve ? undefined : ret.customerId,
              type: "action",
              message: approve
                ? `Return ${ret.id} approved by Support. Assign reverse pickup.`
                : `Return ${ret.id} rejected: ${reason}`,
              link: approve ? "/portal/returns-refunds" : `/orders/${ret.orderId}`,
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: ret.status, after: nextStatus, note: reason },
        ret,
        approve ? `Return ${ret.id} approved.` : `Return ${ret.id} rejected.`
      );
    }

    if (action === "assign_pickup") {
      if (!isStaffRoleAllowed(actor, ["operations_manager", "support_agent", "support_lead"])) {
        return fail("FORBIDDEN", "Not authorised to assign reverse pickup.");
      }
      if (ret.status !== "approved") return fail("INVALID_STATE", "Return must be approved before assigning pickup.");
      const partnerId = String(payload.partnerId ?? "").trim();
      if (!partnerId) return fail("VALIDATION_ERROR", "Select a delivery partner for reverse pickup.");
      return commit(
        (prev) => ({
          returns: prev.returns.map((r) =>
            r.id === ret.id ? { ...r, status: "pickup_assigned", pickupPartnerId: partnerId } : r
          ),
          notifications: [
            {
              id: nextId("NTF"),
              targetUser: partnerId,
              targetRole: "delivery_partner",
              type: "action",
              message: `Reverse pickup ${ret.id} assigned for ${ret.orderId}.`,
              link: "/delivery-partner/returns",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: ret.status, after: "pickup_assigned" },
        ret,
        `Reverse pickup ${ret.id} assigned to ${partnerId}.`
      );
    }

    if (action === "collect") {
      if (!isStaffRoleAllowed(actor, ["delivery_partner"])) {
        return fail("FORBIDDEN", "Only Delivery Partner can collect reverse pickup.");
      }
      if (ret.pickupPartnerId !== actor.id) return fail("FORBIDDEN", "Not assigned to you.");
      if (ret.status !== "pickup_assigned") return fail("INVALID_STATE", "Return pickup not ready to collect.");
      return commit(
        (prev) => ({
          returns: prev.returns.map((r) =>
            r.id === ret.id
              ? { ...r, status: "collected", collectedAt: nowIso, pickupCondition: String(payload.condition ?? "Sealed / Good") }
              : r
          ),
        }),
        { before: ret.status, after: "collected" },
        ret,
        `Return ${ret.id} collected from customer.`
      );
    }

    if (action === "handover_warehouse") {
      if (!isStaffRoleAllowed(actor, ["delivery_partner", "warehouse_manager", "quality_checker"])) {
        return fail("FORBIDDEN", "Not authorised to record return handover.");
      }
      if (ret.status !== "collected") return fail("INVALID_STATE", "Collect return before warehouse handover.");
      return commit(
        (prev) => ({
          returns: prev.returns.map((r) =>
            r.id === ret.id ? { ...r, status: "handed_to_warehouse", handedToWarehouseAt: nowIso } : r
          ),
          handoverLedger: [
            {
              id: nextId("HND"),
              packageId: ret.id,
              orderId: ret.orderId,
              fromStaffId: ret.pickupPartnerId ?? actor.id,
              toPartnerId: actor.id,
              direction: "reverse_return",
              at: nowIso,
              conditionNote: ret.pickupCondition,
            },
            ...prev.handoverLedger,
          ],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "quality_checker",
              type: "action",
              message: `Reverse return ${ret.id} arrived at warehouse for QC inspection.`,
              link: "/warehouse/returns/inspect-approve",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "collected", after: "handed_to_warehouse" },
        ret,
        `Return ${ret.id} handed to warehouse.`
      );
    }

    if (action === "inspect") {
      if (!isStaffRoleAllowed(actor, ["quality_checker", "warehouse_manager"])) {
        return fail("FORBIDDEN", "Only Quality Checker or Warehouse Manager can inspect returned items.");
      }
      if (ret.status !== "handed_to_warehouse") {
        return fail("INVALID_STATE", `Return ${ret.id} must be handed over to warehouse before inspection.`);
      }
      const result = String(payload.result ?? "restock") as "restock" | "damaged" | "refurbish";
      const order = s.orders.find((o) => o.id === ret.orderId);
      const movs: HmStockMovement[] = [];
      let nextStock = s.stock;

      if (order) {
        const retLines = order.items.filter((l) => ret.lineIds.includes(l.lineId));
        nextStock = s.stock.map((rec) => {
          const line = retLines.find((l) => l.productId === rec.productId && l.variantKey === rec.variantKey && rec.warehouseId === order.warehouseId);
          if (!line) return rec;
          const q = line.pickedQty || line.qtyOrdered;
          movs.push({
            id: nextId("MOV"),
            sku: rec.sku,
            warehouseId: rec.warehouseId,
            qty: q,
            fromState: "sold",
            toState: result === "restock" ? "available" : "damaged",
            reason: result === "restock" ? "returned" : "damaged",
            reference: ret.id,
            by: actor.id,
            at: nowIso,
          });
          if (result === "restock") {
            return { ...rec, onHand: rec.onHand + q };
          }
          return { ...rec, onHand: rec.onHand + q, damaged: rec.damaged + q };
        });
      }

      const rfId = nextId("REF");
      const newRefund: HmRefund | null =
        result !== "damaged" || Boolean(payload.allowRefundDespiteDamage ?? true)
          ? {
              id: rfId,
              orderId: ret.orderId,
              returnId: ret.id,
              source: "return",
              amount: ret.amount,
              method: order?.paymentMethod ?? "upi",
              status: "requested",
              reason: `Return ${ret.id} inspection (${result})`,
              createdAt: nowIso,
            }
          : null;

      return commit(
        (prev) => ({
          stock: nextStock,
          stockMovements: [...movs, ...prev.stockMovements],
          returns: prev.returns.map((r) =>
            r.id === ret.id
              ? {
                  ...r,
                  status: result === "damaged" ? "inspected_damaged" : "inspected_accepted",
                  inspectionResult: result,
                  inspectedBy: actor.name,
                  inspectedAt: nowIso,
                  refundId: newRefund?.id,
                }
              : r
          ),
          refunds: newRefund ? [newRefund, ...prev.refunds] : prev.refunds,
          notifications: newRefund
            ? [
                {
                  id: nextId("NTF"),
                  targetRole: "finance_manager",
                  type: "action",
                  message: `Refund ${newRefund.id} (₹${ret.amount}) created from inspected return ${ret.id}.`,
                  link: "/portal/refund-processing",
                  read: false,
                  at: nowIso,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        }),
        { before: "handed_to_warehouse", after: result },
        ret,
        `Return ${ret.id} inspected (${result}).`
      );
    }
  }

  /* ═══════════════════════════ SUPPORT CASE ACTIONS ═══════════════════════════ */
  if (entity === "support_case") {
    if (action === "create") {
      const order = s.orders.find((o) => o.id === id);
      const body = reason?.trim() || String(payload.message ?? "").trim();
      if (!body) return fail("VALIDATION_ERROR", "Describe the issue before submitting.");
      const caseId = nextId("CASE");
      const sc: HmSupportCase = {
        id: caseId,
        customerId: order?.customerId ?? String(payload.customerId ?? actor.id),
        customerName: order?.customerName ?? String(payload.customerName ?? actor.name),
        customerPhone: order?.customerPhone ?? String(payload.customerPhone ?? ""),
        orderId: order?.id ?? id,
        category: (payload.category as HmSupportCase["category"]) ?? "Complaint",
        priority: (payload.priority as HmSupportCase["priority"]) ?? "High",
        status: "open",
        messages: [
          {
            id: nextId("MSG"),
            senderId: actor.id,
            senderName: actor.name,
            senderRole: actor.role,
            visibility: "customer",
            body,
            at: nowIso,
          },
        ],
        createdAt: nowIso,
        slaDueAt: addDaysIso(nowIso, 1),
      };
      return commit(
        (prev) => ({
          supportCases: [sc, ...prev.supportCases],
          notifications: [
            {
              id: nextId("NTF"),
              targetRole: "support_agent",
              type: "action",
              message: `New support case ${caseId} for order ${sc.orderId}.`,
              link: "/portal/support",
              read: false,
              at: nowIso,
            },
            ...prev.notifications,
          ],
        }),
        { before: "none", after: caseId },
        sc,
        `Support case ${caseId} opened.`
      );
    }

    const sc = s.supportCases.find((c) => c.id === id);
    if (!sc) return fail("NOT_FOUND", `Support case ${id} not found.`);

    if (action === "reply") {
      const body = String(payload.body ?? reason ?? "").trim();
      if (!body) return fail("VALIDATION_ERROR", "Message text cannot be empty.");
      const visibility = payload.internal ? "internal" : "customer";
      const msgEntry = {
        id: nextId("MSG"),
        senderId: actor.id,
        senderName: actor.name,
        senderRole: actor.role,
        visibility: visibility as "customer" | "internal",
        body,
        at: nowIso,
      };
      return commit(
        (prev) => ({
          supportCases: prev.supportCases.map((c) =>
            c.id === sc.id
              ? {
                  ...c,
                  status: c.status === "open" ? "in_progress" : c.status,
                  assignedTo: c.assignedTo ?? actor.id,
                  messages: [...c.messages, msgEntry],
                }
              : c
          ),
        }),
        { before: sc.status, after: `reply(${visibility})` },
        msgEntry,
        visibility === "internal" ? "Internal note added." : "Reply sent to customer."
      );
    }

    if (action === "route" || action === "resolve") {
      if (!isStaffRoleAllowed(actor, ["support_agent", "support_lead"])) {
        return fail("FORBIDDEN", "Only Support can update or resolve cases.");
      }
      const nextStatus = action === "resolve" ? "resolved" : "routed";
      const routedTo = payload.routedTo as HmSupportCase["routedTo"];
      return commit(
        (prev) => ({
          supportCases: prev.supportCases.map((c) =>
            c.id === sc.id
              ? {
                  ...c,
                  status: nextStatus,
                  routedTo: routedTo ?? c.routedTo,
                  resolvedAt: action === "resolve" ? nowIso : c.resolvedAt,
                  resolvedBy: action === "resolve" ? actor.name : c.resolvedBy,
                }
              : c
          ),
        }),
        { before: sc.status, after: nextStatus, note: reason },
        sc,
        action === "resolve" ? `Case ${sc.id} resolved.` : `Case ${sc.id} routed to ${routedTo}.`
      );
    }
  }

  return fail("VALIDATION_ERROR", `Unsupported action ${entity}.${action}`);
}

export function recordAdminSeedAudit(actor: HmActor, action: string, note: string, before = "", after = "") {
  const nowIso = new Date().toISOString();
  let counters = useHm.getState().counters;
  const res = allocateId(counters, "AUD", new Date(nowIso));
  counters = res.nextCounters;
  useHm.setState((prev) => ({
    counters,
    auditLog: [
      {
        id: res.id,
        source: "real",
        actor: `${actor.name} (${actor.id})`,
        role: actor.role,
        action,
        entity: "settings",
        entityId: "hm-unified",
        before,
        after,
        reason: note,
        at: nowIso,
      },
      ...prev.auditLog.slice(0, 499),
    ],
  }));
  broadcastHmChange();
}

export function removeSampleRecords(actor: HmActor): ActionResult<{ removedOrders: number; restoredUnits: number }> {
  if (!isStaffRoleAllowed(actor, ["super_admin"])) {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can remove sample orders." } };
  }
  const nowIso = new Date().toISOString();
  const state = useHm.getState();
  const sampleOrders = state.orders.filter((o) => o.source === "sample");
  const sampleOrderIds = new Set(sampleOrders.map((o) => o.id));
  let counters = state.counters;
  const nextId = (prefix: string) => {
    const r = allocateId(counters, prefix, new Date(nowIso));
    counters = r.nextCounters;
    return r.id;
  };

  // Restore consumed stock via reverse movements (onHand if delivered/sold, reserved/picked/packed if active)
  const soldBySku = new Map<string, { qty: number; ref: string }>();
  const reservedBySku = new Map<string, number>();
  const pickedBySku = new Map<string, number>();
  const packedBySku = new Map<string, number>();

  for (const o of sampleOrders) {
    if (o.status === "cancelled" || o.status === "returned_to_warehouse") continue;
    for (const line of o.items) {
      if (line.itemStatus === "cancelled") continue;
      const key = `${o.warehouseId}:${line.productId}:${line.variantKey}`;
      const qty = line.pickedQty || line.qtyOrdered;
      if (o.status === "delivered") {
        const cur = soldBySku.get(key);
        soldBySku.set(key, { qty: (cur?.qty ?? 0) + qty, ref: o.id });
      } else if (["packed", "qc_pending", "qc_failed", "qc_hold", "qc_passed", "ready_for_dispatch", "assigned_to_partner", "handed_over", "out_for_delivery", "delivery_failed", "reattempt_scheduled"].includes(o.status)) {
        packedBySku.set(key, (packedBySku.get(key) ?? 0) + qty);
      } else if (["picked", "packing", "sent_back"].includes(o.status)) {
        pickedBySku.set(key, (pickedBySku.get(key) ?? 0) + qty);
      } else {
        reservedBySku.set(key, (reservedBySku.get(key) ?? 0) + qty);
      }
    }
  }

  let restoredUnits = 0;
  const reverseMovs: HmStockMovement[] = [];
  const nextStock = state.stock.map((rec) => {
    const key = `${rec.warehouseId}:${rec.productId}:${rec.variantKey}`;
    const sold = soldBySku.get(key);
    const resQty = reservedBySku.get(key) ?? 0;
    const pkQty = pickedBySku.get(key) ?? 0;
    const pckQty = packedBySku.get(key) ?? 0;
    if (!sold && !resQty && !pkQty && !pckQty) return rec;
    if (sold) {
      restoredUnits += sold.qty;
      reverseMovs.push({
        id: nextId("MOV"),
        source: "real",
        sku: rec.sku,
        warehouseId: rec.warehouseId,
        qty: sold.qty,
        fromState: "sold",
        toState: "available",
        reason: "returned",
        reference: `REMOVE-SAMPLE`,
        by: actor.id,
        at: nowIso,
      });
    }
    restoredUnits += resQty + pkQty + pckQty;
    return {
      ...rec,
      onHand: rec.onHand + (sold?.qty ?? 0),
      reserved: Math.max(0, rec.reserved - resQty),
      picked: Math.max(0, rec.picked - pkQty),
      packed: Math.max(0, rec.packed - pckQty),
    };
  });

  // Refund wallets for removed sample weight adjustments
  const nextWallets = { ...state.wallets };
  for (const rf of state.refunds) {
    if ((rf.recordSource === "sample" || sampleOrderIds.has(rf.orderId)) && rf.source === "weight_adjustment") {
      const ord = sampleOrders.find((o) => o.id === rf.orderId);
      if (ord) {
        nextWallets[ord.customerId] = Math.max(0, (nextWallets[ord.customerId] ?? 0) - rf.amount);
      }
    }
  }

  const audId = nextId("AUD");
  const filterNonSample = <T extends { source?: RecordSource; orderId?: string }>(arr: T[]) =>
    arr.filter((x) => x.source !== "sample" && !(x.orderId && sampleOrderIds.has(x.orderId)));

  useHm.setState((prev) => ({
    counters,
    orders: prev.orders.filter((o) => o.source !== "sample"),
    payments: filterNonSample(prev.payments),
    stock: nextStock,
    stockMovements: [
      ...reverseMovs,
      ...prev.stockMovements.filter((m) => m.source !== "sample" && !sampleOrderIds.has(m.reference)),
    ],
    pickingTasks: filterNonSample(prev.pickingTasks),
    packingTasks: filterNonSample(prev.packingTasks),
    qcTasks: filterNonSample(prev.qcTasks),
    packages: filterNonSample(prev.packages),
    deliveryAssignments: filterNonSample(prev.deliveryAssignments),
    handoverLedger: filterNonSample(prev.handoverLedger),
    codCollections: filterNonSample(prev.codCollections),
    codDeposits: prev.codDeposits.filter((d) => d.source !== "sample"),
    returns: filterNonSample(prev.returns),
    refunds: prev.refunds.filter((r) => r.recordSource !== "sample" && !sampleOrderIds.has(r.orderId)),
    supportCases: filterNonSample(prev.supportCases),
    exceptions: filterNonSample(prev.exceptions),
    notifications: prev.notifications.filter((n) => n.source !== "sample"),
    auditLog: [
      {
        id: audId,
        source: "real" as const,
        actor: `${actor.name} (${actor.id})`,
        role: actor.role,
        action: "remove_sample_orders",
        entity: "settings",
        entityId: "hm-unified",
        before: String(sampleOrders.length),
        after: "0",
        reason: `Removed ${sampleOrders.length} sample orders; restored ${restoredUnits} stock unit(s).`,
        at: nowIso,
      },
      ...prev.auditLog.filter((a) => a.source !== "sample").slice(0, 498),
    ],
    wallets: nextWallets,
  }));

  const updated = useHm.getState();
  useOrders.setState({
    orders: updated.orders.map((o) => toLegacyPlacedOrder(o, updated.refunds)),
  });
  broadcastHmChange();
  return {
    ok: true,
    data: { removedOrders: sampleOrders.length, restoredUnits },
    message: `Removed ${sampleOrders.length} sample orders and restored ${restoredUnits} unit(s) of stock.`,
  };
}

void deliveryRules;
