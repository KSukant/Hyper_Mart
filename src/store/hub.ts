/**
 * The shared order pipeline that links the shop and every staff portal:
 *
 *   shop order → Operations releases → Warehouse Manager assigns picker/packer/QC
 *   → Picker picks → Packer packs → QC passes → Manager hands over
 *   → Delivery partner delivers → customer sees "Delivered".
 *
 * Every staff action checks the acting session's permission here (hiding a button
 * is not enough) and returns { ok: false, error } when not allowed. Every
 * successful action is written to the audit log.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { OrderStatus } from "@/types";
import { MASTER_BIN_TEMPLATES as INITIAL_BINS } from "@/data/inventory";
import { getProductById } from "@/lib/catalog";
import {
  DEMO_WAREHOUSE,
  PORTALS,
  ROLES,
  findStaff,
  hasPermission,
  portalOfPermission,
  portalOfRole,
  type Permission,
  type StaffMember,
  type StaffRole,
} from "@/lib/staff";
import { useOrders, type PlacedOrder } from "./index";
import { useStaffSession } from "./staffSession";
import { jsonStorage, throttledLocalStorage } from "./persistStorage";

export type Result<T = undefined> = { ok: true; value?: T } | { ok: false; error: string };

export type HubStatus =
  | "placed"
  | "released"
  | "assigned"
  | "picking"
  | "picked"
  | "packed"
  | "qc_hold"
  | "qc_failed"
  | "qc_passed"
  | "handed_over"
  | "delivered";

export const HUB_STATUS_LABEL: Record<HubStatus, string> = {
  placed: "Waiting for release",
  released: "Released to warehouse",
  assigned: "Staff assigned",
  picking: "Being picked",
  picked: "Picked",
  packed: "Packed, waiting for QC",
  qc_hold: "QC on hold",
  qc_failed: "QC failed",
  qc_passed: "QC passed",
  handed_over: "With delivery partner",
  delivered: "Delivered",
};

/** What the customer sees for each pipeline step. */
const CUSTOMER_STATUS: Record<HubStatus, OrderStatus> = {
  placed: "placed",
  released: "confirmed",
  assigned: "confirmed",
  picking: "picking",
  picked: "picking",
  packed: "packed",
  qc_hold: "packed",
  qc_failed: "picking",
  qc_passed: "packed",
  handed_over: "out_for_delivery",
  delivered: "delivered",
};

export interface HubLine {
  productId: string;
  name: string;
  qty: number;
  picked: boolean;
  short: number;
  packChecked: boolean;
}

export interface HubOrder {
  id: string;
  placedAt: string;
  customerName: string;
  warehouseId: string;
  lines: HubLine[];
  status: HubStatus;
  picker?: string;
  packer?: string;
  qc?: string;
  packaging?: string;
  qcReason?: string;
  deliveredBy?: string;
  updatedAt: string;
}

export interface StockItem { sku: string; name: string; bin: string; qty: number }

export interface StockAdjustment {
  id: string;
  sku: string;
  name: string;
  delta: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  by: string;
  decidedBy?: string;
  at: string;
}

export interface StockTake { id: string; at: string; by: string; counts: { sku: string; expected: number; counted: number }[] }

export interface ReturnInspection { id: string; orderId: string; result: "restock" | "damaged" | "refurbish"; reason: string; by: string; at: string }

export interface AuditEntry {
  id: string;
  at: string;
  employeeId: string;
  role: string;
  action: string;
  record: string;
  detail?: string;
}

export const PACKAGING = ["Paper bag", "Box S", "Box M", "Box L", "Insulated cold box"] as const;

function seedStock(): StockItem[] {
  const seen = new Set<string>();
  return INITIAL_BINS.filter((b) => (seen.has(b.sku) ? false : (seen.add(b.sku), true)))
    .slice(0, 12)
    .map((b) => ({ sku: b.sku, name: b.productName, bin: b.binCode, qty: b.currentQty }));
}

let hubIdSeq = 0;
const uid = (p: string) => {
  hubIdSeq += 1;
  return `${p}-${Date.now().toString(36)}-${String(hubIdSeq).padStart(4, "0")}`;
};
const now = () => new Date().toISOString();

const PERMISSION_TEXT: Record<Permission, string> = {
  "admin.users": "manage staff accounts",
  "admin.catalogue": "edit the catalogue",
  "admin.audit": "read the audit log",
  "support.cases": "work support cases",
  "support.escalate": "handle escalations",
  "finance.ledger": "use the ledger",
  "finance.approve": "approve finance actions",
  "ops.release": "release orders",
  "ops.phone_orders": "take phone orders",
  "wh.assign": "assign warehouse staff",
  "wh.adjust.approve": "approve stock adjustments",
  "wh.handover": "hand parcels to delivery",
  "wh.team": "see the team",
  "wh.reports": "see reports",
  "wh.pick": "pick orders",
  "wh.pack": "pack orders",
  "wh.qc": "pass, fail or hold orders",
  "wh.returns.inspect": "inspect returns",
  "wh.stock.view": "view stock",
  "wh.stock.adjust": "record stock adjustments",
  "wh.stocktake": "run stock take",
  "delivery.deliver": "deliver parcels",
};

/**
 * Never write before this tab has read the saved state, or the write would
 * replace newer data. With localStorage, rehydrate() completes synchronously.
 */
function ensureHydrated() {
  if (!useHub.persist.hasHydrated()) void useHub.persist.rehydrate();
  if (!useStaffSession.persist.hasHydrated()) void useStaffSession.persist.rehydrate();
}

/** Find who is acting for a permission and check they may do it. */
function authorize(permission: Permission): { ok: true; staff: StaffMember } | { ok: false; error: string } {
  ensureHydrated();
  const portal = portalOfPermission(permission);
  const { sessions, overrides, signOut } = useStaffSession.getState();
  const session = sessions[portal];
  if (!session) return { ok: false, error: `Sign in to the ${PORTALS[portal].label} portal first.` };
  const staff = findStaff(session.employeeId, overrides);
  if (!staff) return { ok: false, error: "No account with that employee ID." };
  if (!staff.active) {
    signOut(portal, "This account is switched off. Ask an admin.");
    return { ok: false, error: "This account is switched off. Ask an admin." };
  }
  if (portalOfRole(staff.role) !== portal || !hasPermission(staff.role, permission)) {
    const label = ROLES[staff.role].label;
    return { ok: false, error: `${/^[AEIOU]/.test(label) ? "An" : "A"} ${label} can't ${PERMISSION_TEXT[permission]}.` };
  }
  return { ok: true, staff };
}

interface HubState {
  orders: HubOrder[];
  stock: StockItem[];
  adjustments: StockAdjustment[];
  stockTakes: StockTake[];
  returnInspections: ReturnInspection[];
  audit: AuditEntry[];

  /** Customer side: no staff login needed. */
  ingestShopOrder: (o: PlacedOrder) => void;
  ingestShopOrders: (orders: PlacedOrder[]) => void;
  logSignIn: (staff: StaffMember, action: "Signed in" | "Signed out") => void;

  // Operations
  releaseOrder: (orderId: string) => Result;
  // Warehouse manager
  assignStaff: (orderId: string, a: { picker: string; packer: string; qc: string }) => Result;
  handOver: (orderId: string) => Result;
  decideAdjustment: (id: string, approve: boolean) => Result;
  // Picker
  togglePicked: (orderId: string, productId: string) => Result;
  reportShort: (orderId: string, productId: string, shortQty: number) => Result;
  finishPicking: (orderId: string) => Result;
  // Packer
  togglePackChecked: (orderId: string, productId: string) => Result;
  finishPacking: (orderId: string, packaging: string) => Result;
  // Quality checker
  qcDecision: (orderId: string, decision: "pass" | "fail" | "hold", reason: string) => Result;
  inspectReturn: (orderId: string, result: ReturnInspection["result"], reason: string) => Result;
  // Inventory officer
  recordAdjustment: (sku: string, delta: number, reason: string) => Result;
  recordStockTake: (counts: { sku: string; counted: number }[]) => Result;
  // Delivery
  markDelivered: (orderId: string) => Result;
  // Admin
  setStaffRole: (employeeId: string, role: StaffRole) => Result;
  setStaffActive: (employeeId: string, active: boolean) => Result;
  resetDemoData: () => Result;
}

const initialData = () => ({
  orders: [] as HubOrder[],
  stock: seedStock(),
  adjustments: [] as StockAdjustment[],
  stockTakes: [] as StockTake[],
  returnInspections: [] as ReturnInspection[],
  audit: [] as AuditEntry[],
});

function toHubOrder(o: PlacedOrder): HubOrder {
  return {
    id: o.id,
    placedAt: o.placedAt,
    customerName: o.address?.name ?? "Customer",
    warehouseId: DEMO_WAREHOUSE.id,
    status: "placed",
    updatedAt: now(),
    lines: o.lines.map((l) => ({
      productId: l.productId,
      name: getProductById(l.productId)?.name ?? l.productId,
      qty: l.qty,
      picked: false,
      short: 0,
      packChecked: false,
    })),
  };
}

/** Mirror the pipeline status onto the customer's own order so /orders shows it. */
function syncCustomerOrder(order: HubOrder) {
  const status = CUSTOMER_STATUS[order.status];
  // Pick up writes from other tabs before writing, so we never overwrite a newer order list.
  void useOrders.persist.rehydrate();
  const existing = useOrders.getState().orders.find((o) => o.id === order.id);
  if (!existing || existing.status === status) return;
  useOrders.getState().updateOrder(order.id, {
    status,
    timeline: [...existing.timeline, { status, at: now(), note: HUB_STATUS_LABEL[order.status] }],
  });
}

export const useHub = create<HubState>()(
  persist(
    (set, get) => {
      const audit = (staff: Pick<StaffMember, "employeeId" | "role">, action: string, record: string, detail?: string) => {
        const entry: AuditEntry = {
          id: uid("AUD"),
          at: now(),
          employeeId: staff.employeeId,
          role: ROLES[staff.role].label,
          action,
          record,
          detail,
        };
        set({ audit: [entry, ...get().audit].slice(0, 500) });
      };

      const patchOrder = (id: string, patch: Partial<HubOrder>) => {
        let updated: HubOrder | undefined;
        set({
          orders: get().orders.map((o) => {
            if (o.id !== id) return o;
            updated = { ...o, ...patch, updatedAt: now() };
            return updated;
          }),
        });
        if (updated && patch.status) syncCustomerOrder(updated);
      };

      /** Shared shape of most actions: permission → find order → check → write. */
      const withOrder = (
        permission: Permission,
        orderId: string,
        run: (staff: StaffMember, order: HubOrder) => Result,
      ): Result => {
        const auth = authorize(permission);
        if (!auth.ok) return auth;
        const order = get().orders.find((o) => o.id === orderId);
        if (!order) return { ok: false, error: `Order ${orderId} not found.` };
        return run(auth.staff, order);
      };

      const isAssignee = (staff: StaffMember, id?: string) => !!id && id === staff.employeeId;

      return {
        ...initialData(),

        ingestShopOrder: (o) => {
          ensureHydrated();
          if (get().orders.some((x) => x.id === o.id)) return;
          set({ orders: [toHubOrder(o), ...get().orders] });
        },

        ingestShopOrders: (list) => {
          ensureHydrated();
          const have = new Set(get().orders.map((o) => o.id));
          const fresh = list.filter((o) => !have.has(o.id) && (o.status === "placed" || o.status === "confirmed"));
          if (fresh.length) set({ orders: [...fresh.map(toHubOrder), ...get().orders] });
        },

        logSignIn: (staff, action) => (ensureHydrated(), audit(staff, action, `${PORTALS[portalOfRole(staff.role)].label} portal`)),

        releaseOrder: (id) =>
          withOrder("ops.release", id, (staff, o) => {
            if (o.status !== "placed") return { ok: false, error: `Order is already ${HUB_STATUS_LABEL[o.status].toLowerCase()}.` };
            patchOrder(id, { status: "released" });
            audit(staff, "Released order to warehouse", id, DEMO_WAREHOUSE.id);
            return { ok: true };
          }),

        assignStaff: (id, a) =>
          withOrder("wh.assign", id, (staff, o) => {
            if (!["released", "assigned", "qc_failed"].includes(o.status)) {
              return { ok: false, error: "Only released orders, or orders that failed QC, can be assigned." };
            }
            const { overrides } = useStaffSession.getState();
            const need: [string, StaffRole, string][] = [
              [a.picker, "picker", "picker"],
              [a.packer, "packer", "packer"],
              [a.qc, "quality_checker", "quality checker"],
            ];
            for (const [empId, role, label] of need) {
              const m = empId ? findStaff(empId, overrides) : undefined;
              if (!m || m.role !== role) return { ok: false, error: `Choose a ${label}.` };
              if (!m.active) return { ok: false, error: `${m.name} is switched off.` };
            }
            patchOrder(id, {
              status: "assigned",
              picker: a.picker,
              packer: a.packer,
              qc: a.qc,
              qcReason: undefined,
              lines: o.lines.map((l) => ({ ...l, picked: false, short: 0, packChecked: false })),
            });
            audit(staff, "Assigned staff", id, `Picker ${a.picker}, Packer ${a.packer}, QC ${a.qc}`);
            return { ok: true };
          }),

        togglePicked: (id, productId) =>
          withOrder("wh.pick", id, (staff, o) => {
            if (!isAssignee(staff, o.picker)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "assigned" && o.status !== "picking") return { ok: false, error: "This order is not waiting to be picked." };
            const line = o.lines.find((l) => l.productId === productId);
            if (!line) return { ok: false, error: "Line not found." };
            patchOrder(id, {
              status: "picking",
              lines: o.lines.map((l) => (l.productId === productId ? { ...l, picked: !l.picked, short: l.picked ? l.short : 0 } : l)),
            });
            audit(staff, line.picked ? "Unticked pick line" : "Picked line", id, line.name);
            return { ok: true };
          }),

        reportShort: (id, productId, shortQty) =>
          withOrder("wh.pick", id, (staff, o) => {
            if (!isAssignee(staff, o.picker)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "assigned" && o.status !== "picking") return { ok: false, error: "This order is not waiting to be picked." };
            const line = o.lines.find((l) => l.productId === productId);
            if (!line) return { ok: false, error: "Line not found." };
            const q = Math.round(shortQty);
            if (!(q > 0 && q <= line.qty)) return { ok: false, error: `Short quantity must be between 1 and ${line.qty}.` };
            patchOrder(id, {
              status: "picking",
              lines: o.lines.map((l) => (l.productId === productId ? { ...l, short: q, picked: q < l.qty } : l)),
            });
            audit(staff, "Reported short pick", id, `${line.name}: ${q} short`);
            return { ok: true };
          }),

        finishPicking: (id) =>
          withOrder("wh.pick", id, (staff, o) => {
            if (!isAssignee(staff, o.picker)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "assigned" && o.status !== "picking") return { ok: false, error: "This order is not waiting to be picked." };
            if (!o.lines.every((l) => l.picked || l.short > 0)) return { ok: false, error: "Tick every line or report it short first." };
            patchOrder(id, { status: "picked" });
            audit(staff, "Finished picking", id);
            return { ok: true };
          }),

        togglePackChecked: (id, productId) =>
          withOrder("wh.pack", id, (staff, o) => {
            if (!isAssignee(staff, o.packer)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "picked") return { ok: false, error: "This order is not waiting to be packed." };
            set({
              orders: get().orders.map((x) =>
                x.id === id ? { ...x, updatedAt: now(), lines: x.lines.map((l) => (l.productId === productId ? { ...l, packChecked: !l.packChecked } : l)) } : x,
              ),
            });
            return { ok: true };
          }),

        finishPacking: (id, packaging) =>
          withOrder("wh.pack", id, (staff, o) => {
            if (!isAssignee(staff, o.packer)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "picked") return { ok: false, error: "This order is not waiting to be packed." };
            if (!(PACKAGING as readonly string[]).includes(packaging)) return { ok: false, error: "Choose the packaging." };
            if (!o.lines.every((l) => l.packChecked || l.short >= l.qty)) return { ok: false, error: "Check every item first." };
            patchOrder(id, { status: "packed", packaging });
            audit(staff, "Finished packing", id, packaging);
            return { ok: true };
          }),

        qcDecision: (id, decision, reason) =>
          withOrder("wh.qc", id, (staff, o) => {
            if (!isAssignee(staff, o.qc)) return { ok: false, error: "This order is not assigned to you." };
            if (o.status !== "packed" && o.status !== "qc_hold") return { ok: false, error: "This order is not waiting for QC." };
            const why = reason.trim();
            if (decision !== "pass" && why.length < 3) return { ok: false, error: "Give a reason." };
            const status: HubStatus = decision === "pass" ? "qc_passed" : decision === "fail" ? "qc_failed" : "qc_hold";
            patchOrder(id, { status, qcReason: why || undefined });
            audit(staff, decision === "pass" ? "QC passed" : decision === "fail" ? "QC failed" : "QC hold", id, why || undefined);
            return { ok: true };
          }),

        inspectReturn: (orderId, result, reason) => {
          const auth = authorize("wh.returns.inspect");
          if (!auth.ok) return auth;
          if (!orderId.trim()) return { ok: false, error: "Enter the order or return ID." };
          if (reason.trim().length < 3) return { ok: false, error: "Give a reason." };
          const rec: ReturnInspection = { id: uid("RTN"), orderId: orderId.trim(), result, reason: reason.trim(), by: auth.staff.employeeId, at: now() };
          set({ returnInspections: [rec, ...get().returnInspections] });
          audit(auth.staff, "Inspected return", rec.orderId, `${result}: ${rec.reason}`);
          return { ok: true };
        },

        handOver: (id) =>
          withOrder("wh.handover", id, (staff, o) => {
            if (o.status !== "qc_passed") return { ok: false, error: "Only orders that passed QC can be handed over." };
            patchOrder(id, { status: "handed_over" });
            audit(staff, "Handed parcel to delivery", id);
            return { ok: true };
          }),

        recordAdjustment: (sku, delta, reason) => {
          const auth = authorize("wh.stock.adjust");
          if (!auth.ok) return auth;
          const item = get().stock.find((s) => s.sku === sku);
          if (!item) return { ok: false, error: "Choose a stock item." };
          const d = Math.round(delta);
          if (!d) return { ok: false, error: "Enter a quantity other than 0." };
          if (item.qty + d < 0) return { ok: false, error: "Stock can't go below 0." };
          if (reason.trim().length < 3) return { ok: false, error: "Give a reason." };
          const adj: StockAdjustment = { id: uid("ADJ"), sku, name: item.name, delta: d, reason: reason.trim(), status: "pending", by: auth.staff.employeeId, at: now() };
          set({ adjustments: [adj, ...get().adjustments] });
          audit(auth.staff, "Recorded stock adjustment", sku, `${d > 0 ? "+" : ""}${d}: ${adj.reason}`);
          return { ok: true };
        },

        decideAdjustment: (id, approve) => {
          const auth = authorize("wh.adjust.approve");
          if (!auth.ok) return auth;
          const adj = get().adjustments.find((a) => a.id === id);
          if (!adj) return { ok: false, error: "Adjustment not found." };
          if (adj.status !== "pending") return { ok: false, error: "Already decided." };
          set({
            adjustments: get().adjustments.map((a) => (a.id === id ? { ...a, status: approve ? "approved" : "rejected", decidedBy: auth.staff.employeeId } : a)),
            stock: approve ? get().stock.map((s) => (s.sku === adj.sku ? { ...s, qty: s.qty + adj.delta } : s)) : get().stock,
          });
          audit(auth.staff, approve ? "Approved stock adjustment" : "Rejected stock adjustment", adj.sku, `${adj.delta > 0 ? "+" : ""}${adj.delta}`);
          return { ok: true };
        },

        recordStockTake: (counts) => {
          const auth = authorize("wh.stocktake");
          if (!auth.ok) return auth;
          if (!counts.length) return { ok: false, error: "Count at least one item." };
          const stock = get().stock;
          const rec: StockTake = {
            id: uid("STK"),
            at: now(),
            by: auth.staff.employeeId,
            counts: counts.map((c) => ({ sku: c.sku, counted: c.counted, expected: stock.find((s) => s.sku === c.sku)?.qty ?? 0 })),
          };
          set({ stockTakes: [rec, ...get().stockTakes] });
          const diffs = rec.counts.filter((c) => c.counted !== c.expected).length;
          audit(auth.staff, "Ran stock take", `${rec.counts.length} items`, `${diffs} differences`);
          return { ok: true };
        },

        markDelivered: (id) =>
          withOrder("delivery.deliver", id, (staff, o) => {
            if (o.status !== "handed_over") return { ok: false, error: "This parcel has not been handed over yet." };
            patchOrder(id, { status: "delivered", deliveredBy: staff.employeeId });
            audit(staff, "Delivered order", id);
            return { ok: true };
          }),

        setStaffRole: (employeeId, role) => {
          const auth = authorize("admin.users");
          if (!auth.ok) return auth;
          const { overrides, _setOverride } = useStaffSession.getState();
          const m = findStaff(employeeId, overrides);
          if (!m) return { ok: false, error: "No account with that employee ID." };
          if (portalOfRole(role) !== portalOfRole(m.role)) return { ok: false, error: "A role can only change within the same portal." };
          if (m.employeeId === auth.staff.employeeId && role !== "super_admin") return { ok: false, error: "You can't remove your own admin role." };
          _setOverride(m.employeeId, { role });
          audit(auth.staff, "Changed role", m.employeeId, `${ROLES[m.role].label} → ${ROLES[role].label}`);
          return { ok: true };
        },

        setStaffActive: (employeeId, active) => {
          const auth = authorize("admin.users");
          if (!auth.ok) return auth;
          const { overrides, _setOverride } = useStaffSession.getState();
          const m = findStaff(employeeId, overrides);
          if (!m) return { ok: false, error: "No account with that employee ID." };
          if (m.employeeId === auth.staff.employeeId && !active) return { ok: false, error: "You can't switch off your own account." };
          _setOverride(m.employeeId, { active });
          audit(auth.staff, active ? "Switched account on" : "Switched account off", m.employeeId);
          return { ok: true };
        },

        resetDemoData: () => {
          const auth = authorize("admin.users");
          if (!auth.ok) return auth;
          useStaffSession.getState()._resetOverrides();
          set({ ...initialData() });
          audit(auth.staff, "Reset demo data", "All staff and orders");
          return { ok: true };
        },
      };
    },
    {
      name: "hm-hub",
      version: 2,
      migrate: () => ({
        orders: [],
        stock: seedStock(),
        adjustments: [],
        stockTakes: [],
        returnInspections: [],
        audit: [],
      }),
      storage: jsonStorage(throttledLocalStorage(250)),
      skipHydration: true,
      partialize: (s) => ({
        orders: s.orders,
        stock: s.stock,
        adjustments: s.adjustments,
        stockTakes: s.stockTakes,
        returnInspections: s.returnInspections,
        audit: s.audit,
      }),
    },
  ),
);
