/**
 * Staff portals on the backend (VITE_DATA_SOURCE=api).
 *
 * The portal pages read the `useHm` cache. In api mode this module fills that cache from the real
 * endpoints, scoped to what the signed-in member's permissions allow, and keeps it fresh from the
 * staff event stream. Nothing here decides a status or a stock level: it only copies what the
 * backend says.
 */
import { useHm } from "@/store/hm";
import { onStaffSignOut, useStaffSession } from "@/store/staffSession";
import type {
  HmCodCollection,
  HmCodDeposit,
  HmDeliveryAssignment,
  HmNotification,
  HmOrder,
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
} from "@/store/hmTypes";
import { buildEmptyHmState } from "@/store/hm";
import { apiRequest, isApiDataSource } from "./http";
import { overlayPackerDraft, overlayQcChecklist, resetStaffDrafts } from "./staffActions";
import { hydrateCatalogFromApi } from "./catalogue";
import { mapBackendReturn } from "./mappers";
import {
  mapAdjustment,
  mapCodRow,
  mapDeliveryOrder,
  mapDeliveryRow,
  mapMovement,
  mapOpsOrderDetail,
  mapOpsOrderSummary,
  mapPackages,
  mapPackTask,
  mapPickTask,
  mapQcTask,
  mapStaffNotification,
  mapStockRow,
  mapOrderLine,
  type BAdjustment,
  type BCodRow,
  type BDeliveryRow,
  type BDispatchRow,
  type BMovement,
  type BOpsOrderDetail,
  type BOpsOrderSummary,
  type BPackTask,
  type BPickTask,
  type BQcTask,
  type BStaffNotification,
  type BStockRow,
  type BTaskLine,
} from "./staffMappers";
import { refreshAdminMounted, resetAdminCache } from "./adminSync";

/* ── who is asking ── */

function me(): { employeeId: string; perms: Record<string, string>; warehouse: string | null } | null {
  const { profiles } = useStaffSession.getState();
  const p = Object.values(profiles)[0];
  return p ? { employeeId: p.employeeId, perms: p.permissions, warehouse: p.warehouseCode } : null;
}

const has = (perms: Record<string, string>, ...codes: string[]) => codes.some((c) => c in perms);

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

async function getJson<T>(path: string): Promise<T | null> {
  const res = await apiRequest<T>("GET", path);
  return res.ok ? res.data : null;
}

/* ── loaders: each returns a partial of the useHm state ── */

type Patch = Partial<ReturnType<typeof buildEmptyHmState>>;

async function loadNotifications(): Promise<Patch> {
  const data = await getJson<{ items: BStaffNotification[] }>("/notifications/staff");
  return data ? { notifications: data.items.map(mapStaffNotification) } : {};
}

const detailCache = new Map<string, { status: string; order: HmOrder }>();

/** Operations / manager order queue: summaries for every order, full detail for the live ones. */
async function loadOrders(): Promise<{ orders: HmOrder[] } | null> {
  const first = await getJson<{ items: BOpsOrderSummary[]; total: number; size: number }>(
    "/operations/orders?size=100&page=1",
  );
  if (!first) return null;
  const rows = [...first.items];
  const pages = Math.min(5, Math.ceil(first.total / Math.max(1, first.size)));
  for (let page = 2; page <= pages; page += 1) {
    const more = await getJson<{ items: BOpsOrderSummary[] }>(`/operations/orders?size=100&page=${page}`);
    if (more) rows.push(...more.items);
  }

  const orders: HmOrder[] = [];
  const needDetail: BOpsOrderSummary[] = [];
  for (const row of rows) {
    const cached = detailCache.get(row.orderCode);
    // A locked code changes without the status changing, so out-for-delivery orders are always refetched.
    if (cached && cached.status === row.status && row.status !== "out_for_delivery") {
      orders.push({ ...cached.order, releaseEligible: row.releaseEligible });
    } else {
      needDetail.push(row);
      orders.push({ ...mapOpsOrderSummary(row) });
    }
  }
  await pool(needDetail, 4, async (row) => {
    const d = await getJson<BOpsOrderDetail>(`/operations/orders/${encodeURIComponent(row.orderCode)}`);
    if (!d) return;
    const mapped = mapOpsOrderDetail({ ...d, releaseEligible: row.releaseEligible });
    mapped.releaseEligible = row.releaseEligible;
    detailCache.set(row.orderCode, { status: row.status, order: mapped });
    const idx = orders.findIndex((o) => o.id === row.orderCode);
    if (idx >= 0) orders[idx] = mapped;
  });
  return { orders };
}

interface TaskBundle {
  picking: HmPickingTask[];
  packing: HmPackingTask[];
  qc: HmQcTask[];
  packages: HmPackage[];
  /** Order lines per order, learned from task payloads (for roles that cannot read orders). */
  lines: Map<string, BTaskLine[]>;
  slots: Map<string, { date: string; code: string }>;
  invoices: Map<string, string>;
}

async function loadTasks(perms: Record<string, string>, employeeId: string): Promise<TaskBundle> {
  const out: TaskBundle = { picking: [], packing: [], qc: [], packages: [], lines: new Map(), slots: new Map(), invoices: new Map() };
  const jobs: Array<Promise<void>> = [];

  const addLines = (orderCode: string, lines: BTaskLine[] | undefined, slot: { date: string; code: string }) => {
    out.slots.set(orderCode, slot);
    if (lines?.length) {
      const merged = out.lines.get(orderCode) ?? [];
      for (const l of lines) {
        const at = merged.findIndex((m) => m.lineCode === l.lineCode);
        if (at >= 0) merged[at] = { ...merged[at], ...l };
        else merged.push(l);
      }
      out.lines.set(orderCode, merged);
    }
  };

  const pickPath = has(perms, "task.pick.assign") ? "/fulfilment/picking" : has(perms, "task.pick.complete") ? "/fulfilment/picking/my" : null;
  if (pickPath) {
    jobs.push(
      getJson<{ items: BPickTask[] }>(pickPath).then((d) => {
        for (const t of d?.items ?? []) {
          out.picking.push(mapPickTask(pickPath.endsWith("/my") ? { ...t, assignedTo: t.assignedTo ?? employeeId } : t));
          addLines(t.orderCode, t.lines, t.slot);
        }
      }),
    );
  }
  const packPath = has(perms, "task.pick.assign") ? "/fulfilment/packing" : has(perms, "task.pack.complete") ? "/fulfilment/packing/my" : null;
  if (packPath) {
    jobs.push(
      getJson<{ items: BPackTask[] }>(packPath).then((d) => {
        for (const t of d?.items ?? []) {
          out.packing.push(mapPackTask(packPath.endsWith("/my") ? { ...t, assignedTo: t.assignedTo ?? employeeId } : t));
          addLines(t.orderCode, t.lines, t.slot);
          const byCode = new Map((t.lines ?? []).map((l) => [l.lineCode, l.lineCode]));
          out.packages.push(...mapPackages(t.orderCode, t.packages ?? [], byCode));
        }
      }),
    );
  }
  const qcPath = has(perms, "task.pick.assign") ? "/fulfilment/qc" : has(perms, "qc.decide") ? "/fulfilment/qc/my" : null;
  if (qcPath) {
    jobs.push(
      getJson<{ items: BQcTask[] }>(qcPath).then((d) => {
        for (const t of d?.items ?? []) {
          out.qc.push(mapQcTask(qcPath.endsWith("/my") ? { ...t, assignedTo: t.assignedTo ?? employeeId } : t));
          addLines(t.orderCode, t.lines, t.slot);
          if (t.invoiceNo) out.invoices.set(t.orderCode, t.invoiceNo);
          const byCode = new Map((t.lines ?? []).map((l) => [l.lineCode, l.lineCode]));
          const pkgs = mapPackages(t.orderCode, t.packages ?? [], byCode);
          for (const p of pkgs) if (!out.packages.some((x) => x.id === p.id)) out.packages.push(p);
        }
      }),
    );
  }
  await Promise.all(jobs);
  return out;
}

/** An order the caller cannot read in full: just what the task payloads reveal. */
function stubOrderFromTasks(
  orderCode: string,
  lines: BTaskLine[],
  slot: { date: string; code: string },
  status: HmOrder["status"],
): HmOrder {
  const base = mapOpsOrderSummary({
    orderCode,
    status,
    paymentMethod: "cod",
    paymentStatus: "pending",
    slot,
  });
  return {
    ...base,
    items: lines.map((l, i) =>
      mapOrderLine(
        {
          lineCode: l.lineCode,
          skuCode: l.skuCode,
          name: l.name,
          qtyOrdered: l.requiredQty,
          unitPricePaise: 0,
          lineTotalPaise: 0,
          soldByWeight: l.soldByWeight,
          estimatedWeightGrams: l.estimatedWeightGrams,
          barcode: l.barcode,
          pickedQty: l.pickedQty,
          shortQty: l.shortQty,
          packedQty: l.packedQty,
          actualWeightGrams: l.actualWeightGrams,
          itemStatus: l.itemStatus,
        },
        orderCode,
        i,
      ),
    ).map((it, i) => ({ ...it, bin: lines[i].binCode ?? "" })),
  };
}

async function loadDispatch(): Promise<{ rows: BDispatchRow[] }> {
  const d = await getJson<{ items: BDispatchRow[] }>("/delivery/dispatch-queue");
  return { rows: d?.items ?? [] };
}

async function loadInventory(perms: Record<string, string>): Promise<Patch> {
  const patch: Patch = {};
  const stock: HmStockRecord[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 10; i += 1) {
    const path: string = cursor ? `/inventory?cursor=${encodeURIComponent(cursor)}` : "/inventory";
    const page: { items: BStockRow[]; nextCursor?: string | null } | null = await getJson(path);
    if (!page) return patch;
    stock.push(...page.items.map(mapStockRow));
    cursor = page.nextCursor ?? null;
    if (!cursor || page.items.length === 0) break;
  }
  patch.stock = stock;
  const mov = await getJson<{ items: BMovement[] }>("/inventory/movements?limit=100");
  if (mov) patch.stockMovements = mov.items.map(mapMovement);
  if (has(perms, "stock.adjust.request", "stock.adjust.approve", "stock.receive")) {
    const adj = await getJson<{ adjustments?: BAdjustment[]; items?: BAdjustment[] }>("/inventory/adjustments");
    const rows = adj?.adjustments ?? adj?.items ?? [];
    patch.stockAdjustments = rows.map(mapAdjustment) as HmStockAdjustment[];
  }
  return patch;
}

async function loadDelivery(employeeId: string): Promise<{
  assignments: HmDeliveryAssignment[];
  orders: HmOrder[];
  cod: HmCodCollection[];
}> {
  const mine = await getJson<{ items: BDeliveryRow[] }>("/delivery/my");
  const rows = mine?.items ?? [];
  const cash = await getJson<{ items: BCodRow[]; cashInHandPaise: number }>("/cod/my-cash");
  return {
    assignments: rows.map((r) => mapDeliveryRow(r, employeeId)),
    orders: rows.map(mapDeliveryOrder),
    cod: (cash?.items ?? []).map((c) => mapCodRow(c, employeeId)),
  };
}

async function loadPickupReturns(): Promise<HmReturn[]> {
  const d = await getJson<{ items: Parameters<typeof mapBackendReturn>[0][] }>("/returns/pickup/my");
  return (d?.items ?? []).map((r) => mapBackendReturn(r));
}

/* ── orchestration ── */

async function loadFinance(perms: Record<string, string>): Promise<Patch> {
  const out: Patch = {};
  const canRef = has(perms, "refund.prepare", "refund.approve", "refund.release");
  const canCod = has(perms, "cod.deposit.verify", "cod.settlement.approve");
  const canRep = has(perms, "refund.prepare", "refund.approve", "refund.release", "cod.deposit.verify", "audit.view");

  const [refRes, codRes, payRes] = await Promise.all([
    canRef
      ? getJson<{
          items: Array<{
            refundCode: string;
            orderCode: string;
            refundSource: string;
            amountPaise: number;
            method: string;
            status: string;
            reason: string;
            preparedBy: string | null;
            releasedBy: string | null;
            releasedAt: string | null;
            createdAt: string;
          }>;
        }>("/refunds")
      : Promise.resolve(null),
    canCod
      ? getJson<{
          deposits: Array<{
            depositCode: string;
            partnerCode: string;
            amountPaise: number;
            reference: string;
            status: string;
            mismatchType: string | null;
            mismatchNote: string | null;
            verifiedBy: string | null;
            approvedBy: string | null;
            createdAt: string;
          }>;
        }>("/cod/summary")
      : Promise.resolve(null),
    canRep
      ? getJson<{
          payments: Array<{
            paymentCode: string;
            orderCode: string;
            method: string;
            status: string;
            amountPaise: number;
            gatewayPaymentId: string | null;
            gatewayOrderId: string | null;
            createdAt: string;
          }>;
        }>("/reports/payments")
      : Promise.resolve(null),
  ]);

  if (refRes) {
    out.refunds = refRes.items.map((r) => ({
      id: r.refundCode,
      orderId: r.orderCode,
      amount: r.amountPaise / 100,
      method: (r.method as HmRefund["method"]) ?? "upi",
      source: (r.refundSource as HmRefund["source"]) ?? "return",
      reason: r.reason,
      status: (r.status as HmRefund["status"]) ?? "requested",
      preparedBy: r.preparedBy ?? undefined,
      releasedBy: r.releasedBy ?? undefined,
      releasedAt: r.releasedAt ?? undefined,
      createdAt: r.createdAt,
    }));
  }
  if (codRes) {
    out.codDeposits = codRes.deposits.map((d) => ({
      id: d.depositCode,
      source: "real",
      partnerId: d.partnerCode,
      orderIds: [],
      amount: d.amountPaise / 100,
      reference: d.reference,
      status: (d.status as HmCodDeposit["status"]) ?? "submitted",
      verifiedBy: d.verifiedBy ?? undefined,
      approvedBy: d.approvedBy ?? undefined,
      mismatchNote: d.mismatchNote ?? d.mismatchType ?? undefined,
      submittedAt: d.createdAt,
    }));
  }
  if (payRes) {
    out.payments = payRes.payments.map((p) => ({
      id: p.paymentCode,
      source: "real",
      orderId: p.orderCode,
      method: (p.method as HmPayment["method"]) ?? "upi",
      amount: p.amountPaise / 100,
      status: (p.status as HmPayment["status"]) ?? "initiated",
      reference: p.gatewayPaymentId ?? p.gatewayOrderId ?? p.paymentCode,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
    }));
  }
  return out;
}

let running: Promise<void> | null = null;
let again = false;

export function refreshStaffData(): Promise<void> {
  if (!isApiDataSource() || !me()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runRefresh();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function runRefresh(): Promise<void> {
  const who = me();
  if (!who) return;
  void refreshAdminMounted();
  const { perms, employeeId } = who;
  const patch: Patch = {};

  const [notes, tasks, dispatch, inv, ordersRes, delivery, returns, fin] = await Promise.all([
    loadNotifications(),
    loadTasks(perms, employeeId),
    has(perms, "delivery.assign", "dispatch.handover") ? loadDispatch() : Promise.resolve({ rows: [] as BDispatchRow[] }),
    has(perms, "stock.receive", "stock.adjust.request", "stock.adjust.approve", "inventory.view", "task.pick.assign", "order.release")
      ? loadInventory(perms)
      : Promise.resolve({} as Patch),
    has(perms, "order.release", "order.hold", "audit.view", "task.pick.assign", "dispatch.handover") ? loadOrders() : Promise.resolve(null),
    has(perms, "delivery.complete") ? loadDelivery(employeeId) : Promise.resolve(null),
    has(perms, "return.pickup") ? loadPickupReturns() : Promise.resolve([] as HmReturn[]),
    has(perms, "refund.prepare", "refund.approve", "refund.release", "cod.deposit.verify", "cod.settlement.approve", "audit.view")
      ? loadFinance(perms)
      : Promise.resolve({} as Patch),
  ]);

  Object.assign(patch, notes, inv, fin);

  // Orders: full records where the role may read them, stubs from task payloads otherwise.
  const byId = new Map<string, HmOrder>();
  for (const o of ordersRes?.orders ?? []) byId.set(o.id, o);
  for (const [code, lines] of tasks.lines) {
    const existing = byId.get(code);
    const slot = tasks.slots.get(code) ?? { date: "", code: "" };
    if (existing) {
      // Task payloads carry the freshest pick/pack progress.
      byId.set(code, {
        ...existing,
        items: existing.items.map((it) => {
          const l = lines.find((x) => x.lineCode === it.lineId);
          return l
            ? {
                ...it,
                bin: l.binCode ?? it.bin,
                barcode: l.barcode || it.barcode,
                pickedQty: l.pickedQty ?? it.pickedQty,
                shortQty: l.shortQty ?? it.shortQty,
                scannedAtPackQty: l.packedQty ?? it.scannedAtPackQty,
                actualWeightGrams: l.actualWeightGrams ?? it.actualWeightGrams,
              }
            : it;
        }),
      });
    } else {
      const pickStatus = tasks.picking.find((t) => t.orderId === code)?.status;
      const packStatus = tasks.packing.find((t) => t.orderId === code)?.status;
      const qcStatus = tasks.qc.find((t) => t.orderId === code)?.status;
      const status: HmOrder["status"] = qcStatus
        ? qcStatus === "passed"
          ? "ready_for_dispatch"
          : "qc_pending"
        : packStatus
          ? packStatus === "completed"
            ? "qc_pending"
            : "packing"
          : pickStatus === "completed"
            ? "picked"
            : pickStatus === "in_progress"
              ? "picking"
              : "released";
      byId.set(code, stubOrderFromTasks(code, lines, slot, status));
    }
  }
  for (const o of delivery?.orders ?? []) byId.set(o.id, { ...(byId.get(o.id) ?? o), ...o });
  for (const row of dispatch.rows) {
    if (!byId.has(row.orderCode)) {
      byId.set(
        row.orderCode,
        mapOpsOrderSummary({
          orderCode: row.orderCode,
          status: row.status,
          paymentMethod: row.paymentMethod,
          paymentStatus: row.paymentMethod === "cod" ? "pending" : "successful",
          payablePaise: row.finalPayablePaise,
          warehouseCode: row.warehouseCode,
          slot: row.slot,
        }),
      );
    }
  }

  // Who is working on each order, from the task lists and assignments.
  const assignments: HmDeliveryAssignment[] = [...(delivery?.assignments ?? [])];
  for (const row of dispatch.rows) {
    if (row.assignment?.partnerCode && !assignments.some((a) => a.id === row.assignment?.assignmentCode)) {
      assignments.push({
        id: row.assignment.assignmentCode ?? `ASG-${row.orderCode}`,
        source: "real",
        orderId: row.orderCode,
        warehouseId: row.warehouseCode ?? "wh-cbe-01",
        partnerId: row.assignment.partnerCode,
        status: (row.assignment.status as HmDeliveryAssignment["status"]) ?? "assigned",
        packageIds: row.packageCodes,
        collectedPackageIds: [],
        codExpected: row.finalPayablePaise / 100,
        attempts: [],
        assignedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    const pkgIds = row.packageCodes;
    for (const code of pkgIds) {
      if (!tasks.packages.some((p) => p.id === code)) {
        tasks.packages.push({
          id: code,
          source: "real",
          orderId: row.orderCode,
          sequence: tasks.packages.filter((p) => p.orderId === row.orderCode).length + 1,
          itemLineIds: [],
          packagingType: "Box S",
          weightKg: 0,
          checklist: [],
          labelPrinted: true,
          sealed: true,
        });
      }
    }
  }
  const orders = [...byId.values()].map((o) => {
    const pick = tasks.picking.find((t) => t.orderId === o.id);
    const pack = tasks.packing.find((t) => t.orderId === o.id);
    const qc = tasks.qc.find((t) => t.orderId === o.id);
    const asg = assignments.find((a) => a.orderId === o.id && a.status !== "rejected");
    return {
      ...o,
      assignedPickerId: pick?.assignedTo ?? o.assignedPickerId,
      assignedPackerId: pack?.assignedTo ?? o.assignedPackerId,
      assignedQcId: qc?.assignedTo ?? o.assignedQcId,
      assignedPartnerId: asg?.partnerId ?? o.assignedPartnerId,
    };
  });
  orders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  const overlaid = overlayPackerDraft(orders, tasks.packages);
  patch.orders = overlaid.orders;
  patch.pickingTasks = tasks.picking;
  patch.packingTasks = tasks.packing;
  patch.qcTasks = overlayQcChecklist(overlaid.orders, tasks.qc);
  patch.packages = overlaid.packages;
  // A failed attempt that was rescheduled leaves two rows for one order: show only the live one.
  patch.deliveryAssignments = assignments.filter(
    (a) => !(a.status === "failed" && assignments.some((b) => b !== a && b.orderId === a.orderId && b.assignedAt > a.assignedAt)),
  );
  if (delivery) patch.codCollections = delivery.cod;
  if (returns.length) patch.returns = returns;

  useHm.setState(patch as Partial<ReturnType<typeof useHm.getState>>);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("hm:staff-refresh"));
  }
}

/** Forget one order's cached detail (notes, slot, holds change it without a status change). */
export function invalidateOrderDetail(orderCode: string): void {
  detailCache.delete(orderCode);
}

/* ── notifications ── */

export async function markStaffNotificationRead(id: string): Promise<void> {
  useHm.setState((s) => ({ notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) }));
  await apiRequest("POST", `/notifications/staff/${encodeURIComponent(id)}/read`, {});
}

export async function markAllStaffNotificationsRead(): Promise<void> {
  useHm.setState((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
  await apiRequest("POST", "/notifications/staff/read-all", {});
}

/* ── live stream ── */

const STAFF_EVENTS = [
  "staff.changed",
  "notification.order.released",
  "notification.task.assigned",
  "notification.order.shortage",
  "notification.shortage.call_me",
  "notification.refund.requested",
  "notification.refund.prepared",
  "notification.refund.approved",
  "notification.refund.rejected",
  "notification.refund.processed",
  "notification.cod.deposit_submitted",
  "notification.cod.deposit_verified",
  "notification.cod.deposit_settled",
  "notification.rbac.alert",
  "notification.support.update",
  "support.update",
];

let stopLive: (() => void) | null = null;

/** Connect to /events/staff (reconnects with back-off), and refetch on focus and after a reconnect. */
export function startStaffLiveSync(): () => void {
  if (!isApiDataSource() || typeof window === "undefined") return () => {};
  if (stopLive) return stopLive;

  let closed = false;
  let es: EventSource | null = null;
  let retry: number | null = null;
  let debounce: number | null = null;
  let backoff = 1500;
  let opened = false;

  const refresh = () => {
    if (debounce !== null) window.clearTimeout(debounce);
    debounce = window.setTimeout(() => void refreshStaffData(), 250);
  };

  const open = () => {
    if (closed) return;
    try {
      es = new EventSource("/api/v1/events/staff", { withCredentials: true });
      es.onopen = () => {
        backoff = 1500;
        // Events missed while disconnected are not replayed: refetch.
        if (opened) refresh();
        opened = true;
      };
      es.onmessage = refresh;
      for (const name of STAFF_EVENTS) es.addEventListener(name, refresh);
      es.onerror = () => {
        es?.close();
        es = null;
        if (!closed) {
          retry = window.setTimeout(() => {
            backoff = Math.min(30_000, backoff * 2);
            open();
          }, backoff);
        }
      };
    } catch {
      /* EventSource unavailable */
    }
  };

  const onVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", onVisible);
  open();

  const stop = () => {
    closed = true;
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", onVisible);
    if (retry !== null) window.clearTimeout(retry);
    if (debounce !== null) window.clearTimeout(debounce);
    es?.close();
    stopLive = null;
  };
  stopLive = stop;
  return stop;
}

let started: Promise<void> | null = null;

/** Load this member's data and open the live stream, once per sign-in. */
export function ensureStaffData(): Promise<void> {
  if (!isApiDataSource() || !me()) return Promise.resolve();
  if (!started) {
    started = (async () => {
      await hydrateCatalogFromApi();
      await refreshStaffData();
      startStaffLiveSync();
    })();
  }
  return started;
}

onStaffSignOut(() => {
  resetAdminCache();
  stopLive?.();
  started = null;
  resetStaffDrafts();
  detailCache.clear();
  // The next person on this browser must not see this person's data.
  useHm.setState({ ...buildEmptyHmState(useHm.getState().settings), stock: [] });
});

export type { HmNotification };
