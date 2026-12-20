/**
 * Staff actions on the backend (VITE_DATA_SOURCE=api).
 *
 * Every function sends the action to its real endpoint and then refetches. None of them computes
 * a status, a stock level or an amount: the backend decides and this module copies the answer.
 * The only local state is the packer's *draft* (packages not yet created on the server), which the
 * backend needs in one call.
 */
import { buildPackageChecklist, buildQcChecklist } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type {
  HmActor,
  HmDeliveryAssignment,
  HmException,
  HmOrder,
  HmPackage,
  HmPackingTask,
  HmPickingTask,
  HmQcTask,
  HmReturn,
  HmStockAdjustment,
  HmStockMovement,
} from "@/store/hmTypes";
import { apiRequest, newIdempotencyKey } from "./http";
import { invalidateOrderDetail, refreshStaffData } from "./staffSync";
import type { ApiResult } from "./types";

const fail = <T>(message: string, code = "VALIDATION_ERROR"): ApiResult<T> => ({ ok: false, error: { code, message } });
const rupeesToPaise = (n: number) => Math.round(n * 100);

/* ── one request at a time per action (double taps send once) ── */

const inFlight = new Map<string, Promise<ApiResult<unknown>>>();

async function call<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<ApiResult<T>> {
  const key = `${method} ${path} ${JSON.stringify(body ?? null)}`;
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<ApiResult<T>>;
  const run = (async () => {
    const res = await apiRequest<T>(method, path, body ?? (method === "GET" ? undefined : {}), headers);
    // Success or refusal, the backend's state is the truth: pull it back.
    await refreshStaffData();
    return res;
  })();
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

const enc = encodeURIComponent;

/* ── lookups in the cache ── */

const state = () => useHm.getState();
const pickTask = (idOrOrder: string) => state().pickingTasks.find((t) => t.id === idOrOrder || t.orderId === idOrOrder);
const packTask = (idOrOrder: string) => state().packingTasks.find((t) => t.id === idOrOrder || t.orderId === idOrOrder);
const qcTask = (idOrOrder: string) => state().qcTasks.find((t) => t.id === idOrOrder || t.orderId === idOrOrder);
const orderOf = (id: string) => state().orders.find((o) => o.id === id);
const assignmentOf = (idOrOrder: string) =>
  state().deliveryAssignments.find((a) => a.id === idOrOrder) ??
  [...state().deliveryAssignments]
    .filter((a) => a.orderId === idOrOrder && a.status !== "rejected" && a.status !== "returned_to_warehouse")
    .sort((a, b) => (a.assignedAt < b.assignedAt ? 1 : -1))[0];

/* ═══════════ Operations ═══════════ */

export async function releaseOrderApi(orderId: string, note?: string): Promise<ApiResult<HmOrder>> {
  const res = await call("POST", `/operations/orders/${enc(orderId)}/release`, note ? { note } : {});
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function bulkReleaseOrdersApi(
  orderIds: string[],
): Promise<ApiResult<{ released: string[]; failed: Array<{ id: string; message: string }> }>> {
  const res = await call<{ released: Array<string | { orderCode: string }>; failed: Array<{ orderCode: string; message: string }> }>(
    "POST",
    "/operations/orders/bulk-release",
    { orderCodes: orderIds },
  );
  if (!res.ok) return res as ApiResult<never>;
  const released = res.data.released.map((r) => (typeof r === "string" ? r : r.orderCode));
  const failed = res.data.failed.map((f) => ({ id: f.orderCode, message: f.message }));
  // One line per order, so Operations sees exactly which ones did not go.
  const text = [
    `Released ${released.length} of ${orderIds.length}.`,
    ...failed.map((f) => `${f.id}: ${f.message}`),
  ].join(" ");
  return { ok: true, data: { released, failed }, message: text };
}

export async function holdOrderApi(orderId: string, reason: string): Promise<ApiResult<HmOrder>> {
  invalidateOrderDetail(orderId);
  const res = await call("POST", `/operations/orders/${enc(orderId)}/hold`, { reason });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function unholdOrderApi(orderId: string, note?: string): Promise<ApiResult<HmOrder>> {
  invalidateOrderDetail(orderId);
  const res = await call("POST", `/operations/orders/${enc(orderId)}/unhold`, note ? { note } : {});
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function cancelOrderStaffApi(orderId: string, reason: string): Promise<ApiResult<HmOrder>> {
  const res = await call("POST", `/operations/orders/${enc(orderId)}/cancel`, { reason });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function changeOrderSlotApi(orderId: string, slotDate: string, slotCode: string): Promise<ApiResult<HmOrder>> {
  invalidateOrderDetail(orderId);
  const res = await call("PATCH", `/operations/orders/${enc(orderId)}/slot`, { slotDate, slotCode });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function addOrderNoteApi(orderId: string, note: string): Promise<ApiResult<HmOrder>> {
  invalidateOrderDetail(orderId);
  const res = await call("POST", `/operations/orders/${enc(orderId)}/notes`, { note });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

/* ═══════════ Warehouse: picking, packing, QC ═══════════ */

export async function assignWarehouseStaffApi(
  orderId: string,
  who: { pickerId?: string; packerId?: string; qcId?: string },
): Promise<ApiResult<HmOrder>> {
  // Look at the server's tasks as they are now, not as they were when the page last loaded.
  await refreshStaffData();
  const jobs: Array<{ path: string; employeeId: string; label: string }> = [];
  const waiting: string[] = [];
  const pick = pickTask(orderId);
  const pack = packTask(orderId);
  const qc = qcTask(orderId);
  const open = (status?: string) => status !== "completed" && status !== "passed" && status !== "failed";
  if (who.pickerId) {
    if (pick && open(pick.status)) jobs.push({ path: `/fulfilment/picking/${enc(pick.id)}/assign`, employeeId: who.pickerId, label: "picker" });
    else if (!pick) waiting.push("picker");
  }
  if (who.packerId) {
    if (pack && open(pack.status)) jobs.push({ path: `/fulfilment/packing/${enc(pack.id)}/assign`, employeeId: who.packerId, label: "packer" });
    else if (!pack) waiting.push("packer");
  }
  if (who.qcId) {
    if (qc && open(qc.status)) jobs.push({ path: `/fulfilment/qc/${enc(qc.id)}/assign`, employeeId: who.qcId, label: "QC" });
    else if (!qc) waiting.push("QC");
  }
  if (!jobs.length) {
    return fail("Nothing to assign right now. Packing and QC tasks appear when the step before them finishes.");
  }
  for (const j of jobs) {
    const res = await call("POST", j.path, { employeeId: j.employeeId });
    if (!res.ok) return res as ApiResult<HmOrder>;
  }
  const done = jobs.map((j) => j.label).join(", ");
  const later = waiting.length ? ` ${waiting.join(" and ")} can be assigned once that step is reached.` : "";
  return { ok: true, data: orderOf(orderId) as HmOrder, message: `Team assigned to ${orderId} (${done}).${later}` };
}

export async function startPickingApi(taskIdOrOrder: string): Promise<ApiResult<HmPickingTask>> {
  const t = pickTask(taskIdOrOrder);
  if (!t) return fail("Picking task not found.", "NOT_FOUND");
  const res = await call("POST", `/fulfilment/picking/${enc(t.id)}/start`);
  return res.ok ? { ok: true, data: pickTask(t.id) as HmPickingTask } : (res as ApiResult<HmPickingTask>);
}

export async function scanPickLineApi(
  taskIdOrOrder: string,
  barcode: string,
  qty?: number,
): Promise<ApiResult<HmOrder>> {
  const t = pickTask(taskIdOrOrder);
  if (!t) return fail("Picking task not found.", "NOT_FOUND");
  // A scan with no quantity picks whatever is still missing on the matching line.
  const code = barcode.trim();
  const line = orderOf(t.orderId)?.items.find((l) => l.barcode === code && l.itemStatus !== "cancelled");
  const remaining = line ? Math.max(1, line.qtyOrdered - line.pickedQty - line.shortQty) : 1;
  void remaining;
  // One scan is one unit, as at the shelf; a line of 3 takes 3 scans.
  const res = await call("POST", `/fulfilment/picking/${enc(t.id)}/scan`, { code, qty: qty ?? 1 });
  return res.ok ? { ok: true, data: orderOf(t.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function recordPickWeightApi(
  taskIdOrOrder: string,
  lineId: string,
  grams: number,
): Promise<ApiResult<HmOrder>> {
  const t = pickTask(taskIdOrOrder);
  if (!t) return fail("Picking task not found.", "NOT_FOUND");
  const res = await call("POST", `/fulfilment/picking/${enc(t.id)}/weight`, {
    lineCode: lineId,
    actualWeightGrams: Math.round(grams),
  });
  return res.ok ? { ok: true, data: orderOf(t.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function reportPickShortageApi(
  taskIdOrOrder: string,
  lineId: string,
  foundQty: number,
  reason: string,
): Promise<ApiResult<HmException>> {
  const t = pickTask(taskIdOrOrder);
  if (!t) return fail("Picking task not found.", "NOT_FOUND");
  const line = orderOf(t.orderId)?.items.find((l) => l.lineId === lineId);
  if (!line) return fail("Line not found.", "NOT_FOUND");
  const shortQty = Math.max(1, line.qtyOrdered - Math.max(0, foundQty));
  const res = await call("POST", `/fulfilment/picking/${enc(t.id)}/shortage`, { lineCode: lineId, shortQty, reason });
  return res.ok ? { ok: true, data: {} as HmException } : (res as ApiResult<HmException>);
}

export async function completePickingApi(taskIdOrOrder: string): Promise<ApiResult<HmOrder>> {
  const t = pickTask(taskIdOrOrder);
  if (!t) return fail("Picking task not found.", "NOT_FOUND");
  const res = await call("POST", `/fulfilment/picking/${enc(t.id)}/complete`);
  return res.ok ? { ok: true, data: orderOf(t.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function startPackingApi(taskIdOrOrder: string): Promise<ApiResult<HmPackingTask>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const res = await call("POST", `/fulfilment/packing/${enc(t.id)}/start`);
  return res.ok ? { ok: true, data: packTask(t.id) as HmPackingTask } : (res as ApiResult<HmPackingTask>);
}

/* ── the packer's draft: scans and packages that the backend learns about in one call ── */

interface DraftPackage {
  id: string;
  packagingType: HmPackage["packagingType"];
  weightKg: number;
  lineIds: string[];
  checked: Set<string>;
}
const packScans = new Map<string, Map<string, number>>(); // orderId -> lineId -> scanned qty
const packDrafts = new Map<string, DraftPackage[]>(); // orderId -> draft packages
const sealed = new Map<string, Set<string>>(); // server package code -> ticked checklist ids
let draftSeq = 0;

export function resetStaffDrafts(): void {
  packScans.clear();
  packDrafts.clear();
  sealed.clear();
}

/** Draft packages, scan tallies and ticks merged over what the server returned. */
export function overlayPackerDraft(orders: HmOrder[], packages: HmPackage[]): { orders: HmOrder[]; packages: HmPackage[] } {
  const outPackages: HmPackage[] = packages.map((p) => {
    const order = orders.find((o) => o.id === p.orderId);
    const ticked = sealed.get(p.id);
    const list = order ? buildPackageChecklist(order) : [];
    return {
      ...p,
      checklist: list.map((c) => ({ ...c, checked: p.labelPrinted ? true : Boolean(ticked?.has(c.id)) })),
    };
  });
  for (const [orderId, drafts] of packDrafts) {
    const order = orders.find((o) => o.id === orderId);
    if (!order) continue;
    drafts.forEach((d, i) => {
      outPackages.push({
        id: d.id,
        source: "real",
        orderId,
        sequence: packages.filter((p) => p.orderId === orderId).length + i + 1,
        itemLineIds: d.lineIds,
        packagingType: d.packagingType,
        weightKg: d.weightKg,
        checklist: buildPackageChecklist(order).map((c) => ({ ...c, checked: d.checked.has(c.id) })),
        labelPrinted: false,
        sealed: false,
      });
    });
  }
  const outOrders = orders.map((o) => {
    const scans = packScans.get(o.id);
    const mine = outPackages.filter((p) => p.orderId === o.id);
    if (!scans && !mine.length) return o;
    return {
      ...o,
      items: o.items.map((l) => {
        const pkg = mine.find((p) => p.itemLineIds.includes(l.lineId));
        return {
          ...l,
          scannedAtPackQty: Math.max(l.scannedAtPackQty, scans?.get(l.lineId) ?? 0, pkg && !pkg.id.startsWith("DRAFT") ? l.pickedQty : 0),
          packageId: pkg?.id ?? l.packageId,
        };
      }),
    };
  });
  return { orders: outOrders, packages: outPackages };
}

function repaint(): void {
  const s = state();
  const { orders, packages } = overlayPackerDraft(
    s.orders.map((o) => ({ ...o, items: o.items.map((l) => ({ ...l })) })),
    s.packages.filter((p) => !p.id.startsWith("DRAFT")),
  );
  useHm.setState({ orders, packages });
}

export async function scanPackItemApi(taskIdOrOrder: string, barcode: string): Promise<ApiResult<HmOrder>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const order = orderOf(t.orderId);
  const code = barcode.trim();
  const line = order?.items.find((l) => l.barcode === code && l.itemStatus !== "cancelled" && l.pickedQty > 0);
  if (!order || !line) return fail(`Barcode ${code || "(empty)"} does not match any picked item in this order.`);
  const scans = packScans.get(order.id) ?? new Map<string, number>();
  const now = scans.get(line.lineId) ?? 0;
  if (now >= line.pickedQty) return fail(`${line.name} is already fully scanned.`);
  scans.set(line.lineId, now + 1);
  packScans.set(order.id, scans);
  repaint();
  return { ok: true, data: orderOf(order.id) as HmOrder };
}

export async function createPackageApi(
  taskIdOrOrder: string,
  packagingType: HmPackage["packagingType"],
  weightKg: number,
): Promise<ApiResult<HmPackage>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  if (!(weightKg > 0)) return fail("Enter the package weight in kg.");
  const drafts = packDrafts.get(t.orderId) ?? [];
  draftSeq += 1;
  const d: DraftPackage = { id: `DRAFT-${draftSeq}`, packagingType, weightKg, lineIds: [], checked: new Set() };
  packDrafts.set(t.orderId, [...drafts, d]);
  repaint();
  return { ok: true, data: state().packages.find((p) => p.id === d.id) as HmPackage };
}

export async function assignItemToPackageApi(
  taskIdOrOrder: string,
  packageId: string,
  lineId: string,
): Promise<ApiResult<{ packageId: string; lineId: string }>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const drafts = packDrafts.get(t.orderId) ?? [];
  const mine = drafts.find((d) => d.id === packageId);
  if (!mine) return fail("This package is already created. Items can only be added before its label is printed.");
  for (const d of drafts) d.lineIds = d.lineIds.filter((l) => l !== lineId || d === mine);
  mine.lineIds = mine.lineIds.includes(lineId) ? mine.lineIds.filter((l) => l !== lineId) : [...mine.lineIds, lineId];
  repaint();
  return { ok: true, data: { packageId, lineId } };
}

export async function togglePackageChecklistApi(
  taskIdOrOrder: string,
  packageId: string,
  checkId: string,
): Promise<ApiResult<{ packageId: string; checkId: string }>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const d = (packDrafts.get(t.orderId) ?? []).find((x) => x.id === packageId);
  if (d) {
    if (d.checked.has(checkId)) d.checked.delete(checkId);
    else d.checked.add(checkId);
  } else {
    const set = sealed.get(packageId) ?? new Set<string>();
    if (set.has(checkId)) set.delete(checkId);
    else set.add(checkId);
    sealed.set(packageId, set);
  }
  repaint();
  return { ok: true, data: { packageId, checkId } };
}

/** Printing the label is when the package is created on the server (it needs its items). */
export async function printPackageLabelApi(
  taskIdOrOrder: string,
  packageId: string,
): Promise<ApiResult<{ packageId: string }>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const order = orderOf(t.orderId);
  const drafts = packDrafts.get(t.orderId) ?? [];
  const d = drafts.find((x) => x.id === packageId);
  let code = packageId;
  if (d) {
    if (!d.lineIds.length) return fail("Add at least one item to this package before printing its label.");
    const items = d.lineIds.map((lineId) => {
      const l = order?.items.find((x) => x.lineId === lineId);
      return { lineCode: lineId, qty: l?.pickedQty ?? 1 };
    });
    const res = await call<{ packageCode: string }>("POST", `/fulfilment/packing/${enc(t.id)}/packages`, {
      packagingType: d.packagingType,
      weightKg: d.weightKg,
      items,
    });
    if (!res.ok) return res as ApiResult<{ packageId: string }>;
    code = res.data.packageCode;
    sealed.set(code, new Set(d.checked));
    packDrafts.set(t.orderId, drafts.filter((x) => x.id !== d.id));
  }
  const label = await call("GET", `/fulfilment/packing/${enc(t.id)}/packages/${enc(code)}/label`);
  if (!label.ok) return label as ApiResult<{ packageId: string }>;
  repaint();
  return { ok: true, data: { packageId: code } };
}

export async function completePackingApi(taskIdOrOrder: string): Promise<ApiResult<HmOrder>> {
  const t = packTask(taskIdOrOrder);
  if (!t) return fail("Packing task not found.", "NOT_FOUND");
  const res = await call<{ creditPaise?: number }>("POST", `/fulfilment/packing/${enc(t.id)}/complete`);
  if (!res.ok) return res as ApiResult<HmOrder>;
  packScans.delete(t.orderId);
  packDrafts.delete(t.orderId);
  const credit = res.data?.creditPaise ?? 0;
  const text = credit > 0
    ? `Packing completed for ${t.orderId}. Sent to QC. Credit for unavailable items: ₹${(credit / 100).toFixed(2)}.`
    : undefined;
  return { ok: true, data: orderOf(t.orderId) as HmOrder, ...(text ? { message: text } : {}) };
}

export async function sendBackPackingApi(): Promise<ApiResult<HmException>> {
  return fail("Sending a packed order back is decided at QC. Ask the QC checker to fail it.");
}

/* ── QC ── */

const qcTicks = new Map<string, Set<string>>(); // qc code -> ticked checklist ids

/** QC checklist items (the checker ticks them; the verdict and the ticks go to the backend). */
export function overlayQcChecklist(orders: HmOrder[], tasks: HmQcTask[]): HmQcTask[] {
  return tasks.map((t) => {
    const order = orders.find((o) => o.id === t.orderId);
    const ticked = qcTicks.get(t.id);
    return { ...t, checklist: (order ? buildQcChecklist(order) : []).map((c) => ({ ...c, checked: Boolean(ticked?.has(c.id)) })) };
  });
}

export async function toggleQcChecklistApi(
  qcOrOrder: string,
  checkId: string,
): Promise<ApiResult<{ id: string; checkId: string }>> {
  const t = qcTask(qcOrOrder);
  if (!t) return fail("QC task not found.", "NOT_FOUND");
  const set = qcTicks.get(t.id) ?? new Set<string>();
  if (set.has(checkId)) set.delete(checkId);
  else set.add(checkId);
  qcTicks.set(t.id, set);
  useHm.setState({ qcTasks: overlayQcChecklist(state().orders, state().qcTasks) });
  return { ok: true, data: { id: t.id, checkId } };
}

async function decideQc(
  qcOrOrder: string,
  decision: "pass" | "fail",
  reason?: string,
): Promise<ApiResult<{ invoiceNo?: string; orderStatus?: string }>> {
  const t = qcTask(qcOrOrder);
  if (!t) return fail("QC task not found.", "NOT_FOUND");
  const checks = t.checklist.map((c) => ({ checkKey: c.id, passed: decision === "pass" ? true : c.checked }));
  const res = await call<{ invoiceNo?: string; orderStatus?: string }>("POST", `/fulfilment/qc/${enc(t.id)}/decide`, {
    decision,
    checks,
    ...(reason ? { reason } : {}),
  });
  return res;
}

export async function passQcApi(qcOrOrder: string): Promise<ApiResult<HmOrder>> {
  const t = qcTask(qcOrOrder);
  const res = await decideQc(qcOrOrder, "pass");
  if (!res.ok) return res as ApiResult<HmOrder>;
  const invoice = res.data?.invoiceNo;
  return {
    ok: true,
    data: orderOf(t?.orderId ?? qcOrOrder) as HmOrder,
    message: `QC passed for ${t?.orderId ?? qcOrOrder}.${invoice ? ` Invoice ${invoice}.` : ""} Ready for dispatch.`,
  };
}

export async function failQcApi(qcOrOrder: string, reason: string): Promise<ApiResult<HmException>> {
  const res = await decideQc(qcOrOrder, "fail", reason);
  return res.ok ? { ok: true, data: {} as HmException } : (res as ApiResult<HmException>);
}

export async function holdQcApi(): Promise<ApiResult<HmException>> {
  return fail("QC hold isn't available yet. Pass or fail the order.");
}

/* ═══════════ Dispatch & delivery ═══════════ */

export async function assignDeliveryPartnerApi(orderId: string, partnerId: string): Promise<ApiResult<HmOrder>> {
  const res = await call("POST", `/delivery/orders/${enc(orderId)}/assign`, { partnerCode: partnerId });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function bulkAssignDeliveryApi(
  items: Array<{ orderId: string; partnerId: string }>,
): Promise<ApiResult<{ assigned: string[]; failed: Array<{ id: string; message: string }> }>> {
  const res = await call<{
    assigned?: Array<{ orderCode: string }>;
    results?: Array<{ orderCode: string; ok?: boolean; message?: string }>;
    failed?: Array<{ orderCode: string; message: string }>;
  }>("POST", "/delivery/orders/assign/bulk", {
    assignments: items.map((i) => ({ orderCode: i.orderId, partnerCode: i.partnerId })),
  });
  if (!res.ok) return res as ApiResult<never>;
  return {
    ok: true,
    data: {
      assigned: (res.data.assigned ?? []).map((a) => a.orderCode),
      failed: (res.data.failed ?? []).map((f) => ({ id: f.orderCode, message: f.message })),
    },
  };
}

export async function confirmHandoverApi(orderId: string, packageIds: string[], note?: string): Promise<ApiResult<HmOrder>> {
  const res = await call("POST", `/delivery/orders/${enc(orderId)}/handover`, {
    scannedPackageCodes: packageIds,
    ...(note ? { conditionNote: note } : {}),
  });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function resolveFailedDeliveryApi(
  orderId: string,
  disposition: "reattempt" | "return",
  note?: string,
): Promise<ApiResult<HmOrder>> {
  const last = state().deliveryAssignments.find((a) => a.orderId === orderId);
  const res = await call("POST", `/delivery/orders/${enc(orderId)}/disposition`, {
    action: disposition === "return" ? "rto" : "reattempt",
    ...(note ? { note } : {}),
    ...(disposition === "reattempt" && last?.partnerId ? { partnerCode: last.partnerId } : {}),
  });
  return res.ok ? { ok: true, data: orderOf(orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function receiveRtoApi(orderId: string, packageCodes: string[], note?: string): Promise<ApiResult<unknown>> {
  return call("POST", `/delivery/orders/${enc(orderId)}/rto-receive`, {
    scannedPackageCodes: packageCodes,
    ...(note ? { note } : {}),
  });
}

export async function unlockDeliveryCodeApi(orderId: string, reason: string): Promise<ApiResult<unknown>> {
  // Operations does not own the assignment, so ask the order's detail which one is live.
  let code = state().deliveryAssignments.find((x) => x.orderId === orderId && x.status !== "failed")?.id;
  if (!code) {
    const d = await apiRequest<{ deliveryPartner?: { assignmentCode?: string } | null }>(
      "GET",
      `/operations/orders/${enc(orderId)}`,
    );
    if (d.ok) code = d.data.deliveryPartner?.assignmentCode;
  }
  if (!code) return fail("No delivery assignment found for this order.", "NOT_FOUND");
  invalidateOrderDetail(orderId);
  return call("POST", `/delivery/${enc(code)}/unlock-code`, { reason });
}

export async function acceptDeliveryApi(idOrOrder: string): Promise<ApiResult<HmDeliveryAssignment>> {
  const a = assignmentOf(idOrOrder);
  if (!a) return fail("Delivery not found.", "NOT_FOUND");
  const res = await call("POST", `/delivery/${enc(a.id)}/accept`);
  return res.ok ? { ok: true, data: assignmentOf(a.id) as HmDeliveryAssignment } : (res as ApiResult<HmDeliveryAssignment>);
}

export async function rejectDeliveryApi(): Promise<ApiResult<HmOrder>> {
  return fail("Declining a delivery isn't available yet. Ask Operations to reassign it.");
}

export async function startDeliveryApi(idOrOrder: string): Promise<ApiResult<HmOrder>> {
  const a = assignmentOf(idOrOrder);
  if (!a) return fail("Delivery not found.", "NOT_FOUND");
  const res = await call("POST", `/delivery/${enc(a.id)}/start`);
  return res.ok ? { ok: true, data: orderOf(a.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function completeDeliveryApi(
  idOrOrder: string,
  code: string,
  opts?: { cashCollected?: number; codMode?: "cash" | "upi"; note?: string; photoObjectKey?: string },
): Promise<ApiResult<HmOrder>> {
  const a = assignmentOf(idOrOrder);
  if (!a) return fail("Delivery not found.", "NOT_FOUND");
  const body: Record<string, unknown> = { deliveryCode: code.trim() };
  if (opts?.cashCollected !== undefined) {
    body.codCollectedPaise = rupeesToPaise(opts.cashCollected);
    body.codMode = opts.codMode ?? "cash";
  }
  if (opts?.note) body.note = opts.note;
  if (opts?.photoObjectKey) body.photoObjectKey = opts.photoObjectKey;
  const res = await call("POST", `/delivery/${enc(a.id)}/complete`, body);
  return res.ok ? { ok: true, data: orderOf(a.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

export async function failDeliveryApi(idOrOrder: string, reason: string): Promise<ApiResult<HmOrder>> {
  const a = assignmentOf(idOrOrder);
  if (!a) return fail("Delivery not found.", "NOT_FOUND");
  const res = await call("POST", `/delivery/${enc(a.id)}/fail`, { reason });
  return res.ok ? { ok: true, data: orderOf(a.orderId) as HmOrder } : (res as ApiResult<HmOrder>);
}

/* ═══════════ Inventory ═══════════ */

export async function receiveGoodsApi(
  skuKey: string,
  warehouseId: string,
  qty: number,
  batchNo?: string,
  expiryDate?: string,
): Promise<ApiResult<HmStockMovement>> {
  const rec = state().stock.find((r) => r.sku === skuKey);
  if (!rec) return fail("SKU not found.", "NOT_FOUND");
  const res = await call("POST", "/inventory/receive", {
    warehouseCode: warehouseId,
    referenceCode: `GRN-${Date.now().toString(36).toUpperCase()}`,
    lines: [{ barcode: rec.barcode, qty, ...(batchNo ? { batchNo } : {}), ...(expiryDate ? { expiryDate } : {}) }],
  });
  return res.ok ? { ok: true, data: state().stockMovements[0] } : (res as ApiResult<HmStockMovement>);
}

export async function requestStockAdjustmentApi(
  skuKey: string,
  warehouseId: string,
  delta: number,
  reason: string,
): Promise<ApiResult<HmStockAdjustment>> {
  const rec = state().stock.find((r) => r.sku === skuKey);
  if (!rec) return fail("SKU not found.", "NOT_FOUND");
  const res = await call("POST", "/inventory/adjustments", {
    warehouseCode: warehouseId,
    skuCode: rec.skuCode ?? rec.barcode,
    delta,
    reason,
  });
  return res.ok ? { ok: true, data: state().stockAdjustments[0] } : (res as ApiResult<HmStockAdjustment>);
}

export async function decideStockAdjustmentApi(
  adjustmentId: string,
  approve: boolean,
  note?: string,
): Promise<ApiResult<HmStockAdjustment>> {
  const res = await call("POST", `/inventory/adjustments/${enc(adjustmentId)}/decide`, { approve, ...(note ? { note } : {}) });
  return res.ok
    ? { ok: true, data: state().stockAdjustments.find((a) => a.id === adjustmentId) as HmStockAdjustment }
    : (res as ApiResult<HmStockAdjustment>);
}

/* ═══════════ COD ═══════════ */

export async function submitCodDepositApi(orderIds: string[], amountRupees: number, reference: string): Promise<ApiResult<unknown>> {
  return call(
    "POST",
    "/cod/deposits",
    { orderCodes: orderIds, amountPaise: rupeesToPaise(amountRupees), reference },
    { "Idempotency-Key": newIdempotencyKey() },
  );
}

/* ═══════════ Return pickups ═══════════ */

export async function collectReturnPickupApi(returnId: string, outcome: "collected" | "failed", note?: string): Promise<ApiResult<HmReturn>> {
  const res = await call("POST", `/returns/${enc(returnId)}/pickup`, { outcome, ...(note ? { note } : {}) });
  return res.ok ? { ok: true, data: state().returns.find((r) => r.id === returnId) as HmReturn } : (res as ApiResult<HmReturn>);
}

export async function handoverReturnApi(returnId: string): Promise<ApiResult<HmReturn>> {
  const res = await call("POST", `/returns/${enc(returnId)}/handover-warehouse`);
  return res.ok ? { ok: true, data: state().returns.find((r) => r.id === returnId) as HmReturn } : (res as ApiResult<HmReturn>);
}

export async function inspectReturnApi(
  returnId: string,
  items: Array<{ lineCode: string; condition: "good" | "damaged" | "rejected" }>,
  note?: string,
): Promise<ApiResult<HmReturn>> {
  const res = await call("POST", `/returns/${enc(returnId)}/inspect`, { items, ...(note ? { note } : {}) });
  return res.ok ? { ok: true, data: state().returns.find((r) => r.id === returnId) as HmReturn } : (res as ApiResult<HmReturn>);
}
