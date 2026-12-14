"use client";
/**
 * The shared HyperMart hub: one source of truth for orders, returns, refunds, COD cash, stock moves,
 * staff and the audit trail. The shop and every staff portal read and write this store.
 *
 * No backend yet: the hub is saved in localStorage ("hm-hub") and open tabs stay in sync through the
 * browser's storage event (see components/hub/HubSync.tsx). When a backend arrives, replace the actions
 * below with API calls; the screens only use the hooks and actions exported here.
 */
import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import type { Order, OrderStatus, SavedAddress } from "@/types";
import { demoCustomers, demoOrders, deliverySlots } from "@/mocks";
import { getProductById, setStockDeltas, stockKey } from "@/lib/catalog";
import { can, ROLES, SEED_STAFF, type Permission, type StaffMember } from "@/lib/staff";

/* ───────────── Types ───────────── */

/** Where an order is inside the business. The customer sees the coarser `status`. */
export type FulfilmentStage =
  | "awaiting_release" // placed, Operations has not released it to the warehouse
  | "awaiting_pick" // in the warehouse queue; picker may or may not be assigned
  | "picking"
  | "awaiting_pack"
  | "packing"
  | "awaiting_qc"
  | "ready_to_ship" // QC passed, waiting for a delivery partner
  | "out_for_delivery"
  | "delivery_failed"
  | "delivered"
  | "cancelled";

export const STAGE_LABEL: Record<FulfilmentStage, string> = {
  awaiting_release: "Awaiting release",
  awaiting_pick: "Waiting to pick",
  picking: "Picking",
  awaiting_pack: "Waiting to pack",
  packing: "Packing",
  awaiting_qc: "Waiting for QC",
  ready_to_ship: "Ready to ship",
  out_for_delivery: "Out for delivery",
  delivery_failed: "Delivery failed",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const CUSTOMER_STATUS: Record<FulfilmentStage, OrderStatus> = {
  awaiting_release: "placed",
  awaiting_pick: "confirmed",
  picking: "picking",
  awaiting_pack: "picking",
  packing: "picking",
  awaiting_qc: "packed",
  ready_to_ship: "packed",
  out_for_delivery: "out_for_delivery",
  delivery_failed: "out_for_delivery",
  delivered: "delivered",
  cancelled: "cancelled",
};

export interface Fulfilment {
  stage: FulfilmentStage;
  pickerId?: string;
  packerId?: string;
  qcId?: string;
  deliveryPartnerId?: string;
  /** Line keys ("productId|variantKey") the picker has scanned. */
  pickedLines: string[];
  toteId?: string;
  awb?: string;
  qcNote?: string;
  failReason?: string;
  /** Four-digit code the customer gives the delivery partner. */
  deliveryOtp: string;
}

export interface HubOrder extends Order {
  customerName: string;
  customerPhone: string;
  address: SavedAddress;
  shipments: { label: string; date: string; slotLabel: string; productIds: string[] }[];
  gift?: { recipientName: string; message: string; hidePrice: boolean };
  installationSlot?: string;
  codConfirmation?: boolean;
  refund?: { amount: number; expected: string; status: string };
  fulfilment: Fulfilment;
}

export type ReturnStatus =
  | "requested" // customer asked
  | "approved" // support approved, pickup not scheduled yet
  | "rejected"
  | "pickup_scheduled"
  | "picked_up"
  | "inspected_pass" // warehouse passed it; refund waits for Finance
  | "inspected_fail"
  | "refunded";

export const RETURN_LABEL: Record<ReturnStatus, string> = {
  requested: "Requested",
  approved: "Approved",
  rejected: "Rejected",
  pickup_scheduled: "Pickup scheduled",
  picked_up: "Picked up",
  inspected_pass: "Passed inspection",
  inspected_fail: "Failed inspection",
  refunded: "Refunded",
};

export interface HubReturn {
  id: string;
  orderId: string;
  customerId: string;
  customerName: string;
  productId: string;
  variantKey: string;
  qty: number;
  amount: number;
  reason: string;
  notes: string;
  status: ReturnStatus;
  pickupPartnerId?: string;
  inspectionNote?: string;
  createdAt: string;
  timeline: { status: ReturnStatus; at: string; by: string; note?: string }[];
}

export interface HubRefund {
  id: string;
  orderId: string;
  returnId?: string;
  customerName: string;
  amount: number;
  method: string;
  reason: string;
  status: "pending" | "released";
  createdAt: string;
  releasedAt?: string;
  releasedBy?: string;
}

export interface CodEntry {
  id: string;
  orderId: string;
  partnerId: string;
  amount: number;
  collectedAt: string;
  status: "with_partner" | "deposited" | "settled";
  depositedAt?: string;
  settledAt?: string;
  settledBy?: string;
}

export interface StockMove {
  id: string;
  at: string;
  productId: string;
  variantKey: string;
  warehouseId: string;
  delta: number;
  reason: string;
  by: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  role: string;
  portal: string;
  action: string;
  ref: string;
  details: string;
}

/** Who is acting: a signed-in staff member, or the customer in the shop. */
export type Actor = StaffMember | { id: string; name: string; customer: true };

const isCustomer = (a: Actor): a is { id: string; name: string; customer: true } => "customer" in a;

interface HubState {
  orders: HubOrder[];
  returns: HubReturn[];
  refunds: HubRefund[];
  cod: CodEntry[];
  stockMoves: StockMove[];
  stockDeltas: Record<string, number>;
  audit: AuditEntry[];
  staff: StaffMember[];
  seq: number;

  placeOrder: (order: Omit<HubOrder, "fulfilment" | "customerName" | "customerPhone"> & Partial<Pick<HubOrder, "customerName" | "customerPhone">>, actor: Actor) => void;
  cancelOrder: (orderId: string, reason: string, actor: Actor) => Result;
  /** Customer changes before the warehouse starts (size, configuration). */
  editOrder: (orderId: string, patch: Pick<Partial<HubOrder>, "lines">, actor: Actor) => Result;
  releaseOrder: (orderId: string, actor: StaffMember) => Result;
  assignStaff: (orderId: string, slot: "pickerId" | "packerId" | "qcId", staffId: string, actor: StaffMember) => Result;
  startPick: (orderId: string, actor: StaffMember) => Result;
  togglePickLine: (orderId: string, lineKey: string, actor: StaffMember) => Result;
  completePick: (orderId: string, toteId: string, actor: StaffMember) => Result;
  startPack: (orderId: string, actor: StaffMember) => Result;
  completePack: (orderId: string, actor: StaffMember) => Result;
  qcDecision: (orderId: string, pass: boolean, note: string, actor: StaffMember) => Result;
  handOver: (orderId: string, partnerId: string, actor: StaffMember) => Result;
  deliver: (orderId: string, otp: string, actor: StaffMember) => Result;
  failDelivery: (orderId: string, reason: string, actor: StaffMember) => Result;
  retryDelivery: (orderId: string, actor: StaffMember) => Result;

  requestReturn: (r: { orderId: string; productId: string; variantKey: string; qty: number; reason: string; notes: string }, actor: Actor) => Result;
  decideReturn: (returnId: string, approve: boolean, note: string, actor: StaffMember) => Result;
  schedulePickup: (returnId: string, partnerId: string, actor: StaffMember) => Result;
  pickupReturn: (returnId: string, actor: StaffMember) => Result;
  inspectReturn: (returnId: string, pass: boolean, note: string, actor: StaffMember) => Result;
  releaseRefund: (refundId: string, actor: StaffMember) => Result;

  depositCod: (codId: string, actor: StaffMember) => Result;
  settleCod: (codId: string, actor: StaffMember) => Result;

  adjustStock: (productId: string, variantKey: string, warehouseId: string, delta: number, reason: string, actor: StaffMember) => Result;
  updateStaff: (staffId: string, patch: Partial<Pick<StaffMember, "role" | "active" | "warehouseId">>, actor: StaffMember) => Result;
  resetDemo: () => void;
}

export type Result = { ok: true } | { ok: false; error: string };
const ok: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });

/* ───────────── Seed data ───────────── */

const now = () => new Date().toISOString();
const otpFor = (id: string) => String(1000 + ([...id].reduce((a, c) => a + c.charCodeAt(0) * 7, 0) % 9000));
const lineKey = (l: { productId: string; variantKey: string }) => `${l.productId}|${l.variantKey}`;

function customerOf(id: string) {
  return demoCustomers.find((c) => c.id === id);
}

function shipmentsFor(o: Order) {
  const slot = deliverySlots.find((s) => s.id === o.slot.slotId);
  const first = getProductById(o.lines[0]?.productId ?? "");
  return [{ label: first?.department === "food" ? "Fresh and chilled" : "Shipment", date: o.slot.date, slotLabel: slot?.label ?? "", productIds: o.lines.map((l) => l.productId) }];
}

const STAGE_FROM_STATUS: Record<OrderStatus, FulfilmentStage> = {
  placed: "awaiting_release",
  confirmed: "awaiting_pick",
  picking: "picking",
  packed: "ready_to_ship",
  out_for_delivery: "out_for_delivery",
  delivered: "delivered",
  cancelled: "cancelled",
  partially_delivered: "delivered",
};

function fromDemo(o: Order): HubOrder {
  const c = customerOf(o.customerId)!;
  const stage = STAGE_FROM_STATUS[o.status];
  const local = o.warehouseId === "wh-cbe-01";
  return {
    ...o,
    customerName: c.name,
    customerPhone: c.phone,
    address: c.addresses.find((a) => a.id === o.addressId) ?? c.addresses[0],
    shipments: shipmentsFor(o),
    fulfilment: {
      stage,
      pickedLines: stage === "picking" ? [] : ["ready_to_ship", "out_for_delivery", "delivered"].includes(stage) ? o.lines.map(lineKey) : [],
      pickerId: stage === "picking" && local ? "st-wh-2" : undefined,
      deliveryPartnerId: ["out_for_delivery", "delivered"].includes(stage) && local ? "st-dl-1" : undefined,
      deliveryOtp: otpFor(o.id),
    },
  };
}

/** Extra orders so every warehouse stage has work in it on a fresh demo. */
function seedQueue(): HubOrder[] {
  const c = demoCustomers[0];
  const a = c.addresses[0];
  const mk = (n: number, hoursAgo: number, stage: FulfilmentStage, lines: [string, string, number, number][], pay: "upi" | "cod", extra: Partial<Fulfilment> = {}): HubOrder => {
    const id = `HM-2026-10-000${200 + n}`;
    const placedAt = new Date(Date.now() - hoursAgo * 3600_000).toISOString();
    const items = lines.reduce((s, [, , q, p]) => s + q * p, 0);
    const codFee = pay === "cod" ? 25 : 0;
    const status = CUSTOMER_STATUS[stage];
    const order: Order = {
      id, customerId: c.id, placedAt, cityId: "cbe", warehouseId: "wh-cbe-01", addressId: a.id, status,
      lines: lines.map(([productId, variantKey, qty, unitPrice]) => ({
        productId, variantKey, qty, unitPrice,
        returnPolicyId: getProductById(productId)?.returnPolicyId ?? "rp-packaged-food", returnPolicyVersion: 1, lineStatus: status,
      })),
      charges: { itemsTotal: items, delivery: 0, coldChain: 0, heavy: 0, cod: codFee, discount: 0, total: items + codFee },
      payment: pay === "cod" ? { method: "cod", status: "cod_due" } : { method: "upi", status: "paid", reference: `UPI-DEMO-${id.slice(-3)}` },
      slot: { date: placedAt.slice(0, 10), slotId: "s-17" },
      timeline: [{ status: "placed", at: placedAt }, ...(status !== "placed" ? [{ status: "confirmed" as const, at: placedAt }] : [])],
    };
    return { ...order, customerName: c.name, customerPhone: c.phone, address: a, shipments: shipmentsFor(order), fulfilment: { stage, pickedLines: [], deliveryOtp: otpFor(id), ...extra } };
  };
  return [
    mk(1, 1, "awaiting_release", [["p-food-002", "default", 2, 48], ["p-food-006", "default", 1, 72]], "cod"),
    mk(2, 2, "awaiting_pick", [["p-food-001", "default", 2, 36], ["p-food-004", "default", 1, 289]], "upi"),
    mk(3, 3, "awaiting_pick", [["p-beau-003", "default", 1, 599]], "upi", { pickerId: "st-wh-3" }),
    mk(4, 4, "awaiting_pack", [["p-fash-003", "default", 1, 1799]], "upi", { pickerId: "st-wh-2", packerId: "st-wh-4", toteId: "TOTE-118" }),
    mk(5, 5, "awaiting_qc", [["p-elec-005", "default", 1, 1899]], "cod", { pickerId: "st-wh-2", packerId: "st-wh-4", qcId: "st-wh-6", toteId: "TOTE-121", awb: "AWB-HM-77120" }),
  ].map((o) => ({ ...o, fulfilment: { ...o.fulfilment, pickedLines: ["awaiting_pack", "awaiting_qc"].includes(o.fulfilment.stage) ? o.lines.map(lineKey) : [] } }));
}

function seedState() {
  const orders = [...seedQueue(), ...demoOrders.map(fromDemo)].sort((x, y) => Date.parse(y.placedAt) - Date.parse(x.placedAt));
  const delivered = orders.find((o) => o.id === "HM-2026-10-000098")!;
  const returns: HubReturn[] = [
    {
      id: "RT-2026-0001", orderId: delivered.id, customerId: delivered.customerId, customerName: delivered.customerName,
      productId: delivered.lines[0].productId, variantKey: delivered.lines[0].variantKey, qty: 1, amount: delivered.lines[0].unitPrice,
      reason: "Size doesn't fit", notes: "Too tight at the shoulders.", status: "requested", createdAt: now(),
      timeline: [{ status: "requested", at: now(), by: delivered.customerName }],
    },
  ];
  const codOrder = orders.find((o) => o.payment.method === "cod" && o.fulfilment.stage === "delivered");
  const cod: CodEntry[] = codOrder ? [{ id: "COD-0001", orderId: codOrder.id, partnerId: "st-dl-1", amount: codOrder.charges.total, collectedAt: now(), status: "deposited", depositedAt: now() }] : [];
  return {
    orders, returns, refunds: [] as HubRefund[], cod, stockMoves: [] as StockMove[], stockDeltas: {} as Record<string, number>,
    audit: [] as AuditEntry[], staff: SEED_STAFF, seq: 1,
  };
}

/* ───────────── Store ───────────── */

const safeStorage: StateStorage = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  removeItem: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export const useHub = create<HubState>()(
  persist(
    (set, get) => {
      /** Writes an audit entry and returns the patch-ready list. */
      const log = (actor: Actor, action: string, ref: string, details: string): AuditEntry => ({
        id: `AU-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        at: now(),
        actorId: actor.id,
        actorName: actor.name,
        role: isCustomer(actor) ? "Customer" : ROLES[actor.role].label,
        portal: isCustomer(actor) ? "shop" : ROLES[actor.role].portal,
        action, ref, details,
      });

      const guard = (actor: StaffMember, permission: Permission): Result | null =>
        can(actor, permission) ? null : fail(`${ROLES[actor.role].label} can't do this (${permission}).`);

      /** Updates one order, keeps customer status and line statuses in step, and logs it. */
      const moveOrder = (orderId: string, actor: Actor, action: string, update: (o: HubOrder) => Omit<Partial<HubOrder>, "fulfilment"> & { fulfilment?: Partial<Fulfilment> }, note?: string): Result => {
        const o = get().orders.find((x) => x.id === orderId);
        if (!o) return fail("Order not found.");
        const u = update(o);
        const fulfilment = { ...o.fulfilment, ...(u.fulfilment ?? {}) };
        const status = CUSTOMER_STATUS[fulfilment.stage];
        const statusChanged = status !== o.status;
        const next: HubOrder = {
          ...o, ...u, fulfilment, status,
          lines: (u.lines ?? o.lines).map((l) => (["returned", "refunded", "substituted"].includes(l.lineStatus) ? l : { ...l, lineStatus: status })),
          timeline: statusChanged ? [...(u.timeline ?? o.timeline), { status, at: now(), note }] : (u.timeline ?? o.timeline),
        };
        set({ orders: get().orders.map((x) => (x.id === orderId ? next : x)), audit: [log(actor, action, orderId, note ?? STAGE_LABEL[fulfilment.stage]), ...get().audit] });
        return ok;
      };

      const changeStock = (moves: Omit<StockMove, "id" | "at">[]) => {
        const deltas = { ...get().stockDeltas };
        const list = moves.map((m) => {
          const key = stockKey(m.productId, m.warehouseId, m.variantKey);
          deltas[key] = (deltas[key] ?? 0) + m.delta;
          return { ...m, id: `SM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, at: now() };
        });
        setStockDeltas(deltas);
        set({ stockDeltas: deltas, stockMoves: [...list, ...get().stockMoves] });
      };

      const addRefund = (r: Omit<HubRefund, "id" | "status" | "createdAt">) => {
        const seq = get().seq + 1;
        const refund: HubRefund = { ...r, id: `RF-2026-${String(seq).padStart(4, "0")}`, status: "pending", createdAt: now() };
        set({ refunds: [refund, ...get().refunds], seq });
        return refund;
      };

      const moveReturn = (returnId: string, actor: Actor, status: ReturnStatus, patch: Partial<HubReturn> = {}, note?: string): Result => {
        const r = get().returns.find((x) => x.id === returnId);
        if (!r) return fail("Return not found.");
        const next = { ...r, ...patch, status, timeline: [...r.timeline, { status, at: now(), by: actor.name, note }] };
        set({ returns: get().returns.map((x) => (x.id === returnId ? next : x)), audit: [log(actor, `Return ${RETURN_LABEL[status].toLowerCase()}`, returnId, note ?? `${r.orderId} · ${getProductById(r.productId)?.name ?? r.productId}`), ...get().audit] });
        return ok;
      };

      const staffOk = (id: string, role: StaffMember["role"]) => get().staff.some((s) => s.id === id && s.role === role && s.active);

      return {
        ...seedState(),

        placeOrder: (order, actor) => {
          const c = customerOf(order.customerId);
          const full: HubOrder = {
            ...order,
            customerName: order.customerName ?? c?.name ?? order.address.name,
            customerPhone: order.customerPhone ?? c?.phone ?? order.address.phone,
            fulfilment: { stage: "awaiting_release", pickedLines: [], deliveryOtp: otpFor(order.id) },
            status: "placed",
          };
          set({ orders: [full, ...get().orders], audit: [log(actor, "Order placed", order.id, `${order.lines.length} item(s) · ₹${order.charges.total} · ${order.payment.method.toUpperCase()}`), ...get().audit] });
          changeStock(order.lines.map((l) => ({ productId: l.productId, variantKey: l.variantKey, warehouseId: order.warehouseId, delta: -l.qty, reason: `Sold · ${order.id}`, by: actor.name })));
        },

        cancelOrder: (orderId, reason, actor) => {
          const o = get().orders.find((x) => x.id === orderId);
          if (!o) return fail("Order not found.");
          if (!["awaiting_release", "awaiting_pick", "picking", "awaiting_pack"].includes(o.fulfilment.stage)) return fail("This order is already packed and can't be cancelled.");
          const prepaid = o.payment.method !== "cod" && o.payment.status === "paid";
          let refund: HubOrder["refund"];
          if (prepaid) {
            addRefund({ orderId, customerName: o.customerName, amount: o.charges.total, method: o.payment.method, reason: `Cancelled: ${reason}` });
            refund = { amount: o.charges.total, expected: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10), status: "Refund pending with Finance" };
          }
          changeStock(o.lines.map((l) => ({ productId: l.productId, variantKey: l.variantKey, warehouseId: o.warehouseId, delta: l.qty, reason: `Cancelled · ${o.id}`, by: actor.name })));
          return moveOrder(orderId, actor, "Order cancelled", () => ({ refund, fulfilment: { stage: "cancelled" } }), reason);
        },

        editOrder: (orderId, patch, actor) => {
          const o = get().orders.find((x) => x.id === orderId);
          if (!o) return fail("Order not found.");
          if (!["awaiting_release", "awaiting_pick"].includes(o.fulfilment.stage)) return fail("The warehouse has started on this order, so it can't be changed.");
          set({ orders: get().orders.map((x) => (x.id === orderId ? { ...x, ...patch } : x)), audit: [log(actor, "Order changed by customer", orderId, "Item options updated"), ...get().audit] });
          return ok;
        },

        releaseOrder: (orderId, actor) => {
          const no = guard(actor, "orders.release"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (o?.fulfilment.stage !== "awaiting_release") return fail("Only new orders can be released.");
          return moveOrder(orderId, actor, "Released to warehouse", () => ({ fulfilment: { stage: "awaiting_pick" } }), "Released to warehouse");
        },

        assignStaff: (orderId, slot, staffId, actor) => {
          const no = guard(actor, "orders.assign_staff"); if (no) return no;
          const role = slot === "pickerId" ? "picker" : slot === "packerId" ? "packer" : "quality_checker";
          if (!staffOk(staffId, role)) return fail("Pick an active staff member with that role.");
          const name = get().staff.find((s) => s.id === staffId)!.name;
          return moveOrder(orderId, actor, `Assigned ${ROLES[role].label.toLowerCase()}`, () => ({ fulfilment: { [slot]: staffId } as Partial<Fulfilment> }), `${ROLES[role].label}: ${name}`);
        },

        startPick: (orderId, actor) => {
          const no = guard(actor, "orders.pick"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "awaiting_pick" || o.fulfilment.pickerId !== actor.id) return fail("This order isn't waiting for you to pick.");
          return moveOrder(orderId, actor, "Picking started", () => ({ fulfilment: { stage: "picking" } }));
        },

        togglePickLine: (orderId, key, actor) => {
          const no = guard(actor, "orders.pick"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "picking" || o.fulfilment.pickerId !== actor.id) return fail("Start picking this order first.");
          const has = o.fulfilment.pickedLines.includes(key);
          set({ orders: get().orders.map((x) => (x.id === orderId ? { ...x, fulfilment: { ...x.fulfilment, pickedLines: has ? x.fulfilment.pickedLines.filter((k) => k !== key) : [...x.fulfilment.pickedLines, key] } } : x)) });
          return ok;
        },

        completePick: (orderId, toteId, actor) => {
          const no = guard(actor, "orders.pick"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "picking" || o.fulfilment.pickerId !== actor.id) return fail("This order isn't being picked by you.");
          if (o.lines.some((l) => !o.fulfilment.pickedLines.includes(lineKey(l)))) return fail("Scan every item before finishing.");
          if (!toteId.trim()) return fail("Enter the tote number.");
          return moveOrder(orderId, actor, "Picking finished", () => ({ fulfilment: { stage: "awaiting_pack", toteId: toteId.trim().toUpperCase() } }), `Tote ${toteId.trim().toUpperCase()}`);
        },

        startPack: (orderId, actor) => {
          const no = guard(actor, "orders.pack"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "awaiting_pack" || o.fulfilment.packerId !== actor.id) return fail("This order isn't waiting for you to pack.");
          return moveOrder(orderId, actor, "Packing started", () => ({ fulfilment: { stage: "packing" } }));
        },

        completePack: (orderId, actor) => {
          const no = guard(actor, "orders.pack"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "packing" || o.fulfilment.packerId !== actor.id) return fail("This order isn't being packed by you.");
          const awb = `AWB-HM-${o.id.slice(-5)}`;
          return moveOrder(orderId, actor, "Packed", () => ({ fulfilment: { stage: "awaiting_qc", awb } }), `Label ${awb}`);
        },

        qcDecision: (orderId, pass, note, actor) => {
          const no = guard(actor, "orders.qc"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "awaiting_qc" || o.fulfilment.qcId !== actor.id) return fail("This parcel isn't waiting for your check.");
          if (!pass && !note.trim()) return fail("Say what's wrong so the packer can fix it.");
          return pass
            ? moveOrder(orderId, actor, "QC passed", () => ({ fulfilment: { stage: "ready_to_ship", qcNote: note } }), note || "QC passed")
            : moveOrder(orderId, actor, "QC failed — back to packing", () => ({ fulfilment: { stage: "awaiting_pack", qcNote: note } }), note);
        },

        handOver: (orderId, partnerId, actor) => {
          const no = guard(actor, "orders.handover"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "ready_to_ship") return fail("Only QC-passed parcels can be handed over.");
          if (!staffOk(partnerId, "delivery_partner")) return fail("Pick an active delivery partner.");
          const name = get().staff.find((s) => s.id === partnerId)!.name;
          return moveOrder(orderId, actor, "Handed to delivery partner", () => ({ fulfilment: { stage: "out_for_delivery", deliveryPartnerId: partnerId } }), `With ${name}`);
        },

        deliver: (orderId, otp, actor) => {
          const no = guard(actor, "orders.deliver"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "out_for_delivery" || o.fulfilment.deliveryPartnerId !== actor.id) return fail("This parcel isn't on your route.");
          if (otp.trim() !== o.fulfilment.deliveryOtp) return fail("That delivery code doesn't match. Ask the customer to read it from their order page.");
          const isCod = o.payment.method === "cod";
          if (isCod) {
            const seq = get().seq + 1;
            set({ seq, cod: [{ id: `COD-${String(seq).padStart(4, "0")}`, orderId, partnerId: actor.id, amount: o.charges.total, collectedAt: now(), status: "with_partner" }, ...get().cod] });
          }
          return moveOrder(orderId, actor, "Delivered", () => ({ payment: isCod ? { ...o.payment, status: "cod_collected" } : o.payment, fulfilment: { stage: "delivered", failReason: undefined } }), isCod ? `Cash collected ₹${o.charges.total}` : "Delivered");
        },

        failDelivery: (orderId, reason, actor) => {
          const no = guard(actor, "orders.deliver"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "out_for_delivery" || o.fulfilment.deliveryPartnerId !== actor.id) return fail("This parcel isn't on your route.");
          if (!reason.trim()) return fail("Choose a reason.");
          return moveOrder(orderId, actor, "Delivery failed", () => ({ fulfilment: { stage: "delivery_failed", failReason: reason } }), reason);
        },

        retryDelivery: (orderId, actor) => {
          const no = guard(actor, "orders.deliver"); if (no) return no;
          const o = get().orders.find((x) => x.id === orderId);
          if (!o || o.fulfilment.stage !== "delivery_failed" || o.fulfilment.deliveryPartnerId !== actor.id) return fail("Nothing to retry.");
          return moveOrder(orderId, actor, "Delivery retried", () => ({ fulfilment: { stage: "out_for_delivery" } }), "Trying again");
        },

        requestReturn: (r, actor) => {
          const o = get().orders.find((x) => x.id === r.orderId);
          if (!o) return fail("Order not found.");
          if (o.status !== "delivered") return fail("Returns open once the order is delivered.");
          const line = o.lines.find((l) => l.productId === r.productId && l.variantKey === r.variantKey);
          if (!line) return fail("That item isn't in this order.");
          if (get().returns.some((x) => x.orderId === r.orderId && x.productId === r.productId && !["rejected", "inspected_fail"].includes(x.status))) return fail("A return for this item is already open.");
          const seq = get().seq + 1;
          const ret: HubReturn = {
            ...r, id: `RT-2026-${String(seq).padStart(4, "0")}`, customerId: o.customerId, customerName: o.customerName,
            amount: line.unitPrice * r.qty, status: "requested", createdAt: now(), timeline: [{ status: "requested", at: now(), by: actor.name }],
          };
          set({ seq, returns: [ret, ...get().returns], audit: [log(actor, "Return requested", ret.id, `${o.id} · ${r.reason}`), ...get().audit] });
          return ok;
        },

        decideReturn: (returnId, approve, note, actor) => {
          const no = guard(actor, "returns.approve"); if (no) return no;
          const r = get().returns.find((x) => x.id === returnId);
          if (r?.status !== "requested") return fail("This return has already been decided.");
          if (!approve && !note.trim()) return fail("Give the customer a reason.");
          return moveReturn(returnId, actor, approve ? "approved" : "rejected", {}, note || undefined);
        },

        schedulePickup: (returnId, partnerId, actor) => {
          const no = guard(actor, "returns.schedule_pickup"); if (no) return no;
          const r = get().returns.find((x) => x.id === returnId);
          if (!r || !["approved", "pickup_scheduled"].includes(r.status)) return fail("Approve the return first.");
          if (!staffOk(partnerId, "delivery_partner")) return fail("Pick an active delivery partner.");
          return moveReturn(returnId, actor, "pickup_scheduled", { pickupPartnerId: partnerId }, `Pickup by ${get().staff.find((s) => s.id === partnerId)!.name}`);
        },

        pickupReturn: (returnId, actor) => {
          const no = guard(actor, "returns.pickup"); if (no) return no;
          const r = get().returns.find((x) => x.id === returnId);
          if (r?.status !== "pickup_scheduled" || r.pickupPartnerId !== actor.id) return fail("This pickup isn't on your route.");
          return moveReturn(returnId, actor, "picked_up");
        },

        inspectReturn: (returnId, pass, note, actor) => {
          const no = guard(actor, "returns.inspect"); if (no) return no;
          const r = get().returns.find((x) => x.id === returnId);
          if (r?.status !== "picked_up") return fail("Only returns that reached the warehouse can be inspected.");
          if (!pass && !note.trim()) return fail("Note why it failed.");
          if (pass) {
            const o = get().orders.find((x) => x.id === r.orderId)!;
            addRefund({ orderId: r.orderId, returnId, customerName: r.customerName, amount: r.amount, method: o.payment.method, reason: `Return ${returnId}: ${r.reason}` });
            changeStock([{ productId: r.productId, variantKey: r.variantKey, warehouseId: o.warehouseId, delta: r.qty, reason: `Return restocked · ${returnId}`, by: actor.name }]);
            set({ orders: get().orders.map((x) => (x.id === o.id ? { ...x, lines: x.lines.map((l) => (l.productId === r.productId && l.variantKey === r.variantKey ? { ...l, lineStatus: "returned" } : l)), refund: { amount: r.amount, expected: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10), status: "Refund pending with Finance" } } : x)) });
          }
          return moveReturn(returnId, actor, pass ? "inspected_pass" : "inspected_fail", { inspectionNote: note }, note || undefined);
        },

        releaseRefund: (refundId, actor) => {
          const no = guard(actor, "refunds.release"); if (no) return no;
          const rf = get().refunds.find((x) => x.id === refundId);
          if (rf?.status !== "pending") return fail("This refund was already released.");
          set({
            refunds: get().refunds.map((x) => (x.id === refundId ? { ...x, status: "released", releasedAt: now(), releasedBy: actor.name } : x)),
            orders: get().orders.map((o) => (o.id === rf.orderId ? {
              ...o,
              refund: { amount: rf.amount, expected: now().slice(0, 10), status: "Refunded" },
              payment: { ...o.payment, status: o.status === "cancelled" ? "refunded" : "partially_refunded" },
              lines: rf.returnId ? o.lines.map((l) => (l.lineStatus === "returned" ? { ...l, lineStatus: "refunded" } : l)) : o.lines,
            } : o)),
            audit: [log(actor, "Refund released", refundId, `₹${rf.amount} to ${rf.customerName} · ${rf.orderId}`), ...get().audit],
          });
          if (rf.returnId) moveReturn(rf.returnId, actor, "refunded", {}, `₹${rf.amount} released`);
          return ok;
        },

        depositCod: (codId, actor) => {
          const no = guard(actor, "cod.collect"); if (no) return no;
          const c = get().cod.find((x) => x.id === codId);
          if (c?.status !== "with_partner" || c.partnerId !== actor.id) return fail("Nothing to deposit.");
          set({ cod: get().cod.map((x) => (x.id === codId ? { ...x, status: "deposited", depositedAt: now() } : x)), audit: [log(actor, "COD cash deposited", codId, `₹${c.amount} · ${c.orderId}`), ...get().audit] });
          return ok;
        },

        settleCod: (codId, actor) => {
          const no = guard(actor, "cod.settle"); if (no) return no;
          const c = get().cod.find((x) => x.id === codId);
          if (c?.status !== "deposited") return fail("Only deposited cash can be settled.");
          set({ cod: get().cod.map((x) => (x.id === codId ? { ...x, status: "settled", settledAt: now(), settledBy: actor.name } : x)), audit: [log(actor, "COD settled", codId, `₹${c.amount} · ${c.orderId}`), ...get().audit] });
          return ok;
        },

        adjustStock: (productId, variantKey, warehouseId, delta, reason, actor) => {
          const no = guard(actor, "stock.adjust"); if (no) return no;
          if (!delta) return fail("Enter a change other than zero.");
          if (!reason.trim()) return fail("Choose a reason.");
          changeStock([{ productId, variantKey, warehouseId, delta, reason, by: actor.name }]);
          set({ audit: [log(actor, "Stock adjusted", productId, `${delta > 0 ? "+" : ""}${delta} · ${reason}`), ...get().audit] });
          return ok;
        },

        updateStaff: (staffId, patch, actor) => {
          const no = guard(actor, "staff.manage"); if (no) return no;
          if (staffId === actor.id && (patch.role || patch.active === false)) return fail("You can't change your own access.");
          const s = get().staff.find((x) => x.id === staffId);
          if (!s) return fail("Staff member not found.");
          set({ staff: get().staff.map((x) => (x.id === staffId ? { ...x, ...patch } : x)), audit: [log(actor, "Staff access changed", s.employeeId, Object.entries(patch).map(([k, v]) => `${k}: ${k === "role" ? ROLES[v as StaffMember["role"]].label : v}`).join(", ")), ...get().audit] });
          return ok;
        },

        resetDemo: () => {
          const fresh = seedState();
          setStockDeltas({});
          set(fresh);
        },
      };
    },
    {
      name: "hm-hub",
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      skipHydration: true,
      partialize: ({ orders, returns, refunds, cod, stockMoves, stockDeltas, audit, staff, seq }) => ({ orders, returns, refunds, cod, stockMoves, stockDeltas, audit, staff, seq }),
      onRehydrateStorage: () => (state) => { if (state) setStockDeltas(state.stockDeltas); },
    },
  ),
);

/* ───────────── Selectors ───────────── */

export const staffName = (staff: StaffMember[], id?: string) => (id ? staff.find((s) => s.id === id)?.name ?? "—" : "Unassigned");
export const productName = (productId: string) => getProductById(productId)?.name ?? productId;
export { lineKey };
