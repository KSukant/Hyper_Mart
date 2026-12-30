import { uploadImageApi } from "@/lib/api/http";
import { markRiderArrivedApi } from "@/lib/api/batch4";
import { fetchRiderMorningRunApi, type MorningRunStop } from "@/lib/api/subscriptions";
import { recordOpenBoxDecisionApi, recordRiderPickupProofApi } from "@/lib/api/custody";
import { riderHandoverExchangeApi, riderInspectExchangeApi } from "@/lib/api/exchange";
import { receiveRtoApi, unholdOrderApi, unlockDeliveryCodeApi } from "@/lib/api/staffActions";
import {
  getHeatStatusApi,
  riderOpenHeatBoxApi,
  riderLeftAtDoorApi,
  riderDoorRefusalApi,
  riderReturnToWarehouseApi,
  type HeatStatus,
} from "@/lib/api/heatDelivery";
import { useCan } from "@/store/staffSession";
import { toast } from "@/components/ui/primitives";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { RotateCcw, Truck, CheckCircle2, AlertTriangle } from "lucide-react";
import { useHm } from "@/store/hm";
import type { HmOrder } from "@/store/hmTypes";
import { useStaffSession } from "@/store/staffSession";
import { PORTALS, ROLES, ROLE_IDS, staffList, type Permission, type StaffMember, type StaffRole } from "@/lib/staff";
import { hasPermission } from "@/lib/staff";
import { useGateStaff } from "./StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, SmallButton, StatusPill, fmtTime, useHubAction } from "./ui";
import { evaluateReleaseChecklist } from "@/lib/orderFlow";
import { releaseOrder, bulkReleaseOrders, holdOrder, cancelOrder } from "@/lib/api/orders";
import { assignWarehouseStaff, confirmHandover, resolveWarehouseException } from "@/lib/api/fulfilment";
import { decideStockAdjustment } from "@/lib/api/inventory";
import {
  assignDeliveryPartner,
  acceptDeliveryAssignment,
  rejectDeliveryAssignment,
  startDelivery,
  verifyDeliveryCodeAndDeliver,
  failDelivery,
  resolveFailedDelivery,
} from "@/lib/api/delivery";
import { getOpenTaskCountsByStaff, toggleStaffActive, updateStaffRole } from "@/lib/api/staff";
import { resetAllActivityData } from "@/lib/api/settings";
import { formatINR } from "@/lib/format";
import { staffActor } from "@/lib/api/types";

const PAGE = 15;

function useStaffByRole() {
  const overrides = useStaffSession((s) => s.overrides);
  return useMemo(() => staffList(overrides), [overrides]);
}

function usePaged<T>(rows: T[]) {
  const [n, setN] = useState(PAGE);
  useEffect(() => setN(PAGE), [rows.length]);
  return { rows: rows.slice(0, n), more: n < rows.length ? () => setN((x) => x + PAGE) : null, total: rows.length };
}

function MoreButton({ more, shown, total }: { more: (() => void) | null; shown: number; total: number }) {
  if (!more) return null;
  return (
    <button type="button" onClick={more} className="mt-2 text-xs font-bold text-[#087A4A] underline">
      Show {Math.min(PAGE, total - shown)} more ({shown} of {total})
    </button>
  );
}

const nameOf = (staff: StaffMember[], id?: string) => staff.find((s) => s.employeeId === id)?.name ?? id ?? "—";

/* ───────────────────────── Operations ───────────────────────── */

export function OpsReleasePanel() {
  const gate = useGateStaff();
  const orders = useHm((s) => s.orders);
  const stock = useHm((s) => s.stock);
  const deliveryAssignments = useHm((s) => s.deliveryAssignments);
  const staff = useStaffByRole();
  const partners = useMemo(() => staff.filter((s) => ROLES[s.role].portal === "delivery" && s.active), [staff]);
  const { msg, runAsync } = useHubAction();

  const [holdOrderId, setHoldOrderId] = useState<string | null>(null);
  const [holdReason, setHoldReason] = useState("");
  const [cancelOrderId, setCancelOrderId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [partnerChoice, setPartnerChoice] = useState<Record<string, string>>({});
  const [unlockReason, setUnlockReason] = useState<Record<string, string>>({});

  const apiMode = true;
  const [vehicleFilter, setVehicleFilter] = useState<"all" | "bike" | "van">("all");
  const canRelease = useCan("operations", "order.release");
  const canHold = useCan("operations", "order.hold");
  // api mode: an unpaid online order ("placed") is listed too, with its PAYMENT_PENDING note.
  const waiting = useMemo(
    () => orders.filter((o) => o.status === "confirmed" || o.status === "on_hold" || (apiMode && o.status === "placed")),
    [orders, apiMode],
  );
  const readyForDispatch = useMemo(() => orders.filter((o) => o.status === "ready_for_dispatch" || o.status === "assigned_to_partner"), [orders]);
  const failedDeliveries = useMemo(() => orders.filter((o) => o.status === "delivery_failed"), [orders]);
  const lockedCodes = useMemo(() => orders.filter((o) => o.deliveryCodeLocked && o.status === "out_for_delivery"), [orders]);
  const paged = usePaged(orders);

  const actor = gate ? staffActor(gate.staff) : { id: "OPS-301", name: "Operations", role: "operations_manager" as StaffRole };

  const bulkIds = waiting.filter((o) => evaluateReleaseChecklist(o, stock).allOk).map((o) => o.id);

  return (
    <Panel
      title="Operations release & dispatch control"
      subtitle="Verify release checklist before sending confirmed orders to warehouse; assign delivery partners once QC passes."
      testId="ops-release"
      right={
        canRelease && bulkIds.length > 1 && (
          <SmallButton onClick={() => runAsync(() => bulkReleaseOrders(actor, bulkIds), `Released ${bulkIds.length} ready orders.`)}>
            Bulk Release ({bulkIds.length})
          </SmallButton>
        )
      }
    >
      {waiting.length === 0 ? (
        <EmptyNote>No confirmed orders waiting release. Orders placed at checkout appear here immediately.</EmptyNote>
      ) : (
        <ul className="divide-y divide-gray-100">
          {waiting.map((o) => {
            const chk = evaluateReleaseChecklist(o, stock);
            return (
              <li key={o.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold">
                      <span className="font-mono">{o.id}</span> · {o.customerName} · {formatINR(o.amounts.finalPayable)} · {o.paymentMethod.toUpperCase()} · {fmtTime(o.createdAt)}
                    </span>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-gray-600">
                      <span>{chk.paymentOk ? "✓" : "✗"} Payment/COD</span>
                      <span>{chk.warehouseMatchesPincode ? "✓" : "✗"} WH match ({o.warehouseId})</span>
                      <span>{chk.stockReserved ? "✓" : "✗"} Stock reserved</span>
                      <span>{chk.addressServiceable ? "✓" : "✗"} Serviceable PIN {o.address.pincode}</span>
                      <span>{chk.notCancelled ? "✓" : "✗"} Active</span>
                      {apiMode && !chk.paymentOk && <span className="font-bold text-amber-700" data-testid="payment-pending">PAYMENT_PENDING</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusPill status={o.status} />
                    {canRelease && (
                      <SmallButton disabled={!chk.allOk} onClick={() => runAsync(() => releaseOrder(actor, o.id), `${o.id} released to warehouse.`)}>
                        Release
                      </SmallButton>
                    )}
                    {canHold && o.status !== "on_hold" && (
                      <SmallButton tone="warn" onClick={() => setHoldOrderId(holdOrderId === o.id ? null : o.id)}>
                        Hold
                      </SmallButton>
                    )}
                    {apiMode && canHold && o.status === "on_hold" && (
                      <SmallButton tone="warn" onClick={() => runAsync(() => unholdOrderApi(o.id), `${o.id} taken off hold.`)}>
                        Unhold
                      </SmallButton>
                    )}
                    {canHold && (
                      <SmallButton tone="danger" onClick={() => setCancelOrderId(cancelOrderId === o.id ? null : o.id)}>
                        Cancel
                      </SmallButton>
                    )}
                  </div>
                </div>
                {holdOrderId === o.id && (
                  <div className="flex gap-2">
                    <input value={holdReason} onChange={(e) => setHoldReason(e.target.value)} placeholder="Reason for hold…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton onClick={() => runAsync(() => holdOrder(actor, o.id, holdReason), `${o.id} put on hold.`).then((ok) => { if (ok) { setHoldOrderId(null); setHoldReason(""); } })}>Confirm Hold</SmallButton>
                  </div>
                )}
                {cancelOrderId === o.id && (
                  <div className="flex gap-2">
                    <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Reason for cancellation…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton tone="danger" onClick={() => runAsync(() => cancelOrder(actor, o.id, cancelReason), `${o.id} cancelled.`).then((ok) => { if (ok) { setCancelOrderId(null); setCancelReason(""); } })}>Confirm Cancel</SmallButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {readyForDispatch.length > 0 && (
        <div className="mt-4 border-t border-gray-200 pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-gray-500">Ready for Delivery Partner Assignment ({readyForDispatch.length})</h3>
            <div className="flex gap-1">
              {(["all", "bike", "van"] as const).map((vf) => (
                <button
                  key={vf}
                  type="button"
                  onClick={() => setVehicleFilter(vf)}
                  className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    vehicleFilter === vf
                      ? "border-[#085A2E] bg-[#085A2E] text-white"
                      : "border-gray-200 bg-white text-gray-600"
                  }`}
                >
                  {vf}
                </button>
              ))}
            </div>
          </div>
          <ul className="divide-y divide-gray-100">
            {readyForDispatch
              .filter((o) => {
                if (vehicleFilter === "all") return true;
                const isVan = o.amounts.heavy > 0;
                return vehicleFilter === "van" ? isVan : !isVan;
              })
              .map((o) => {
              const assigned = deliveryAssignments.find((d) => d.orderId === o.id && d.status !== "rejected");
              const sel = partnerChoice[o.id] ?? o.assignedPartnerId ?? partners[0]?.employeeId ?? "";
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <span>
                    <strong className="font-mono text-sm">{o.id}</strong> · {o.customerName} · {o.address.pincode} · {formatINR(o.amounts.finalPayable)}
                    {assigned && <span className="ml-2 text-emerald-700 font-semibold">(Partner: {nameOf(staff, assigned.partnerId)} · {assigned.status})</span>}
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Delivery partner for ${o.id}`}
                      value={sel}
                      onChange={(e) => setPartnerChoice({ ...partnerChoice, [o.id]: e.target.value })}
                      className="h-9 rounded-lg border border-gray-300 px-2 text-xs"
                    >
                      {partners.map((p) => <option key={p.employeeId} value={p.employeeId}>{p.name} ({p.employeeId})</option>)}
                    </select>
                    <SmallButton onClick={() => runAsync(() => assignDeliveryPartner(actor, o.id, sel), `Partner assigned to ${o.id}.`)}>
                      {assigned ? "Reassign Partner" : "Assign Partner"}
                    </SmallButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {apiMode && canHold && lockedCodes.length > 0 && (
        <div className="mt-4 border-t border-gray-200 pt-3" data-testid="locked-codes">
          <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-rose-600">Locked delivery codes ({lockedCodes.length})</h3>
          <ul className="divide-y divide-gray-100">
            {lockedCodes.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <span><strong className="font-mono">{o.id}</strong> · {o.customerName} · locked after 5 wrong attempts</span>
                <div className="flex gap-2">
                  <input
                    aria-label={`Unlock reason for ${o.id}`}
                    value={unlockReason[o.id] ?? ""}
                    onChange={(e) => setUnlockReason({ ...unlockReason, [o.id]: e.target.value })}
                    placeholder="Reason for unlocking…"
                    className="h-9 rounded-lg border border-gray-300 px-2 text-xs"
                  />
                  <SmallButton onClick={() => runAsync(() => unlockDeliveryCodeApi(o.id, unlockReason[o.id] ?? ""), `Delivery code for ${o.id} unlocked.`)}>
                    Unlock Code
                  </SmallButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {failedDeliveries.length > 0 && (
        <div className="mt-4 border-t border-gray-200 pt-3">
          <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-rose-600">Failed Deliveries ({failedDeliveries.length})</h3>
          <ul className="divide-y divide-gray-100">
            {failedDeliveries.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <span><strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.statusHistory[o.statusHistory.length - 1]?.note}</span>
                <div className="flex gap-2">
                  <SmallButton onClick={() => runAsync(() => resolveFailedDelivery(actor, o.id, "reattempt", "Scheduled reattempt"))}>Schedule Reattempt</SmallButton>
                  <SmallButton tone="danger" onClick={() => runAsync(() => resolveFailedDelivery(actor, o.id, "return", "Returning undelivered parcel to warehouse"))}>Return to Warehouse</SmallButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-2"><ActionMessage msg={msg} /></div>

      {orders.length > 0 && (
        <details className="mt-3" open>
          <summary className="cursor-pointer text-xs font-bold text-gray-700">Control tower — All orders ({orders.length})</summary>
          <ul className="mt-2 divide-y divide-gray-100 text-xs">
            {paged.rows.map((o) => (
              <li key={o.id} className="flex items-center justify-between py-1.5">
                <span><strong className="font-mono">{o.id}</strong> · {o.customerName} · updated {fmtTime(o.updatedAt)}</span>
                <StatusPill status={o.status} />
              </li>
            ))}
          </ul>
          <MoreButton more={paged.more} shown={paged.rows.length} total={paged.total} />
        </details>
      )}
    </Panel>
  );
}

/* ───────────────────────── Warehouse manager ───────────────────────── */

export function ManagerPipelinePanel() {
  const gate = useGateStaff();
  const orders = useHm((s) => s.orders);
  const packages = useHm((s) => s.packages);
  const exceptions = useHm((s) => s.exceptions);
  const deliveryAssignments = useHm((s) => s.deliveryAssignments);
  const staff = useStaffByRole();
  const taskCounts = useMemo(() => getOpenTaskCountsByStaff(), [orders]);
  const { msg, runAsync } = useHubAction();
  const [handoverTicks, setHandoverTicks] = useState<Record<string, boolean>>({});
  const canAssign = useCan("warehouse", "task.pick.assign");
  const canHandover = useCan("warehouse", "dispatch.handover");

  const actor = gate ? staffActor(gate.staff) : { id: "WH-401", name: "Warehouse Manager", role: "warehouse_manager" as StaffRole };

  const toAssign = useMemo(
    () =>
      orders.filter((o) =>
        ((["released", "picking", "picked", "packing", "packed", "qc_pending"])).includes(o.status),
      ),
    [orders]
  );
  const openExceptions = useMemo(() => exceptions.filter((e) => e.status === "open"), [exceptions]);
  const toHandOver = useMemo(() => orders.filter((o) => o.status === "assigned_to_partner"), [orders]);
  const toReceive = useMemo(() => orders.filter((o) => o.status === "returned_to_warehouse"), [orders]);
  const inProgress = useMemo(
    () => orders.filter((o) => !["placed", "confirmed", "on_hold", "delivered", "cancelled", "returned_to_warehouse"].includes(o.status)),
    [orders]
  );
  const paged = usePaged(inProgress);

  return (
    <Panel title="Warehouse allocation, exceptions & dispatch handover" subtitle="Assign pickers/packers/QC (showing live open tasks), resolve shortages/QC fails, and confirm partner handover." testId="manager-pipeline">
      <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-gray-500">Order Staff Allocation ({toAssign.length})</h3>
      {toAssign.length === 0 ? <EmptyNote>Nothing waiting. Operations releases confirmed orders to you.</EmptyNote> : (
        <div className="space-y-2">
          {toAssign.map((o) => (
            <AssignRow
              key={o.id}
              o={o}
              staff={staff}
              counts={taskCounts}
              onAssign={(a) => (canAssign ? runAsync(() => assignWarehouseStaff(actor, o.id, a), `Team assigned to ${o.id}.`) : Promise.resolve(false))}
            />
          ))}
        </div>
      )}

      {openExceptions.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-rose-600">Warehouse Exceptions ({openExceptions.length})</h3>
          <div className="space-y-2">
            {openExceptions.map((exc) => (
              <div key={exc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/50 p-3 text-xs">
                <div>
                  <p className="font-bold text-rose-900">
                    <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                    {exc.id} · {exc.orderId} · {exc.stage.toUpperCase()} ({exc.type})
                  </p>
                  <p className="text-rose-800">{exc.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {exc.stage === "qc" ? (
                    <SmallButton onClick={() => runAsync(() => resolveWarehouseException(actor, exc.id, "requeue_qc", "Re-inspected / fixed"), `Returned ${exc.orderId} to QC.`)}>
                      Resolve & Re-queue QC
                    </SmallButton>
                  ) : (
                    <>
                      <SmallButton onClick={() => runAsync(() => resolveWarehouseException(actor, exc.id, "repick", "Replaced stock from reserve bin"), `Re-pick assigned for ${exc.orderId}.`)}>
                        Replace / Re-pick
                      </SmallButton>
                      <SmallButton tone="warn" onClick={() => runAsync(() => resolveWarehouseException(actor, exc.id, "partial_cancel", "Cancelled unavailable short qty"), `Partial line cancelled on ${exc.orderId}.`)}>
                        Partial Cancel + Refund
                      </SmallButton>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(canHandover) && toReceive.length > 0 && (
        <div className="mt-4" data-testid="rto-receive">
          <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-gray-500">Returned parcels to receive ({toReceive.length})</h3>
          <ul className="divide-y divide-gray-100">
            {toReceive.map((o) => {
              const codes = packages.filter((p) => p.orderId === o.id).map((p) => p.id);
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <span><strong className="font-mono text-sm">{o.id}</strong> · {o.customerName} · Packages: {codes.join(", ") || "—"}</span>
                  <SmallButton onClick={() => runAsync(() => receiveRtoApi(o.id, codes), `${o.id} received back and restocked.`)}>
                    Receive Returned Parcel
                  </SmallButton>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <h3 className="mb-2 mt-4 text-xs font-black uppercase tracking-wider text-gray-500">Ready for Partner Handover ({toHandOver.length})</h3>
      {toHandOver.length === 0 ? <EmptyNote>No orders awaiting courier handover. Orders appear here after Operations assigns a partner.</EmptyNote> : (
        <ul className="divide-y divide-gray-100">
          {toHandOver.map((o) => {
            const assign = deliveryAssignments.find((d) => d.orderId === o.id && d.status !== "rejected");
            const orderPkgs = packages.filter((p) => p.orderId === o.id);
            const pkgIds = orderPkgs.length ? orderPkgs.map((p) => p.id) : [`${o.id}-P1`];
            const allTicked = pkgIds.every((id) => handoverTicks[id]);
            return (
              <li key={o.id} className="space-y-2 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="font-mono text-sm">{o.id}</strong> · Partner: {nameOf(staff, assign?.partnerId)} · Packages: {pkgIds.join(", ")}
                  </span>
                  {canHandover && (
                    <SmallButton disabled={!allTicked} onClick={() => runAsync(() => confirmHandover(actor, o.id, pkgIds), `${o.id} handed over to partner.`)}>
                      <Truck className="h-3.5 w-3.5" aria-hidden /> Confirm Handover
                    </SmallButton>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {pkgIds.map((pid) => (
                    <label key={pid} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-[11px]">
                      <input
                        type="checkbox"
                        checked={Boolean(handoverTicks[pid])}
                        onChange={(e) => setHandoverTicks({ ...handoverTicks, [pid]: e.target.checked })}
                      />
                      Confirm {pid}
                    </label>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-2"><ActionMessage msg={msg} /></div>

      {inProgress.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 text-xs font-black uppercase tracking-wider text-gray-500">Active Warehouse Pipeline ({inProgress.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-gray-500"><tr><th className="py-1">Order</th><th>Status</th><th>Picker</th><th>Packer</th><th>QC</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {paged.rows.map((o) => (
                  <tr key={o.id}>
                    <td className="py-1.5 font-mono">{o.id}</td>
                    <td><StatusPill status={o.status} /></td>
                    <td>{nameOf(staff, o.assignedPickerId)}</td>
                    <td>{nameOf(staff, o.assignedPackerId)}</td>
                    <td>{nameOf(staff, o.assignedQcId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton more={paged.more} shown={paged.rows.length} total={paged.total} />
        </>
      )}
    </Panel>
  );
}

function AssignRow({
  o,
  staff,
  counts,
  onAssign,
}: {
  o: HmOrder;
  staff: StaffMember[];
  counts: Record<string, number>;
  onAssign: (a: { pickerId: string; packerId: string; qcId: string }) => void;
}) {
  const pick = (role: StaffRole) => staff.filter((s) => s.role === role && s.active);
  const [pickerId, setPicker] = useState(o.assignedPickerId ?? pick("picker")[0]?.employeeId ?? "");
  const [packerId, setPacker] = useState(o.assignedPackerId ?? pick("packer")[0]?.employeeId ?? "");
  const [qcId, setQc] = useState(o.assignedQcId ?? pick("quality_checker")[0]?.employeeId ?? "");

  const sel = (label: string, value: string, set: (v: string) => void, role: StaffRole) => (
    <label className="text-xs font-bold text-gray-700">
      {label}
      <select value={value} onChange={(e) => set(e.target.value)} className="mt-0.5 block h-9 w-full rounded-lg border border-gray-300 px-2 text-xs font-normal">
        <option value="">Choose…</option>
        {pick(role).map((s) => (
          <option key={s.employeeId} value={s.employeeId}>
            {s.name} ({s.employeeId} · {counts[s.employeeId] ?? 0} open)
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="rounded-xl border border-gray-200 p-3" data-testid="assign-row">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm"><strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.items.length} lines</span>
        <StatusPill status={o.status} />
      </div>
      <div className="grid gap-2 sm:grid-cols-4 sm:items-end">
        {sel("Picker", pickerId, setPicker, "picker")}
        {sel("Packer", packerId, setPacker, "packer")}
        {sel("QC", qcId, setQc, "quality_checker")}
        <SmallButton onClick={() => onAssign({ pickerId, packerId, qcId })}>Assign</SmallButton>
      </div>
    </div>
  );
}

export function AdjustmentApprovalsPanel() {
  const gate = useGateStaff();
  const adjustments = useHm((s) => s.stockAdjustments);
  const pending = useMemo(() => adjustments.filter((a) => a.status === "pending"), [adjustments]);
  const { msg, runAsync } = useHubAction();
  const actor = gate ? staffActor(gate.staff) : { id: "WH-401", name: "Warehouse Manager", role: "warehouse_manager" as StaffRole };

  return (
    <Panel title="Stock adjustments to approve" subtitle="Requested by inventory officers. On-hand/damaged stock updates only upon approval." testId="adjustment-approvals">
      {pending.length === 0 ? <EmptyNote>No adjustments waiting.</EmptyNote> : (
        <ul className="divide-y divide-gray-100">
          {pending.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span><strong className="font-mono">{a.id}</strong> · {a.sku} · <strong>{a.qtyDelta > 0 ? "+" : ""}{a.qtyDelta}</strong> · {a.reason} · by {a.requestedBy}</span>
              <span className="flex gap-2">
                <SmallButton onClick={() => runAsync(() => decideStockAdjustment(actor, a.id, true), `Adjustment ${a.id} approved.`)}>Approve</SmallButton>
                <SmallButton tone="plain" onClick={() => runAsync(() => decideStockAdjustment(actor, a.id, false, "Rejected by Manager"), `Adjustment ${a.id} rejected.`)}>Reject</SmallButton>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ActionMessage msg={msg} /></div>
    </Panel>
  );
}

export function WarehouseTeamPanel() {
  const staff = useStaffByRole();
  const orders = useHm((s) => s.orders);
  const team = useMemo(() => staff.filter((s) => ROLES[s.role].portal === "warehouse"), [staff]);
  const load = useMemo(() => getOpenTaskCountsByStaff(), [orders]);

  return (
    <Panel title="Team on shift" subtitle="Coimbatore · wh-cbe-01" testId="wh-team">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {team.map((s) => (
          <li key={s.employeeId} className="rounded-xl border border-gray-200 p-3 text-sm">
            <p className="font-bold">{s.name} {!s.active && <span className="text-xs text-rose-600">(switched off)</span>}</p>
            <p className="text-xs text-gray-600">{ROLES[s.role].label} · {s.employeeId}</p>
            <p className="mt-1 text-xs">Open tasks: <strong>{load[s.employeeId] ?? 0}</strong></p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* ───────────────────────── Audit log ───────────────────────── */

export function AuditLogPanel({ title = "Audit log" }: { title?: string }) {
  const audit = useHm((s) => s.auditLog);
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q.trim().toLowerCase());
  const rows = useMemo(
    () => (dq ? audit.filter((a) => `${a.actor} ${a.role} ${a.action} ${a.entityId} ${a.reason ?? ""}`.toLowerCase().includes(dq)) : audit),
    [audit, dq]
  );
  const paged = usePaged(rows);

  return (
    <Panel title={title} subtitle="Every staff and order lifecycle event: who, role, action, target ID and IST timestamp." testId="audit-log"
      right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" aria-label="Filter audit log" className="h-9 w-48 rounded-lg border border-gray-300 px-2 text-xs" />}>
      {rows.length === 0 ? <EmptyNote>No actions recorded yet.</EmptyNote> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-gray-500"><tr><th className="py-1">Time</th><th>Actor</th><th>Role</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {paged.rows.map((a) => (
                <tr key={a.id} data-testid="audit-row">
                  <td className="whitespace-nowrap py-1.5 pr-2">{fmtTime(a.at)}</td>
                  <td className="font-mono">{a.actor}</td>
                  <td>{a.role}</td>
                  <td className="font-semibold">{a.action}</td>
                  <td className="font-mono">{a.entity}:{a.entityId}</td>
                  <td className="text-gray-600">{a.reason ?? (a.after ? `${a.before ?? ""} → ${a.after}` : "—")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <MoreButton more={paged.more} shown={paged.rows.length} total={paged.total} />
    </Panel>
  );
}

/* ───────────────────────── Delivery Partner ───────────────────────── */

export function DeliveryHubPanel() {
  const gate = useGateStaff();
  const assignments = useHm((s) => s.deliveryAssignments);
  const orders = useHm((s) => s.orders);
  const { msg, runAsync } = useHubAction();

  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [codeInputs, setCodeInputs] = useState<Record<string, string>>({});
  const [cashInputs, setCashInputs] = useState<Record<string, string>>({});
  const [diffReasons, setDiffReasons] = useState<Record<string, string>>({});
  const [failId, setFailId] = useState<string | null>(null);
  const [failReason, setFailReason] = useState("Customer unavailable");
  const [codModes, setCodModes] = useState<Record<string, "cash" | "upi">>({});
  const [podPhotos, setPodPhotos] = useState<Record<string, { objectKey: string; thumbUrl: string }>>({});
  const [podErrors, setPodErrors] = useState<Record<string, string>>({});
  const [podUploading, setPodUploading] = useState<Record<string, boolean>>({});
  const [morningRun, setMorningRun] = useState<MorningRunStop[]>([]);
  const [exOpen, setExOpen] = useState<Record<string, boolean>>({});
  const [exImei, setExImei] = useState<Record<string, string>>({});
  const [exRevised, setExRevised] = useState<Record<string, string>>({});
  const [exResetOk, setExResetOk] = useState<Record<string, boolean>>({});
  const [heatStatus, setHeatStatus] = useState<HeatStatus | null>(null);

  useEffect(() => {
    void getHeatStatusApi().then((r) => {
      if (r.ok) setHeatStatus(r.data);
    });
    void fetchRiderMorningRunApi().then((res) => {
      if (res.ok) setMorningRun(res.data.stops);
    });
  }, [assignments.length]);

  const actor = gate ? staffActor(gate.staff) : { id: "DL-501", name: "Delivery Partner", role: "delivery_partner" as StaffRole };
  const mine = useMemo(
    () => assignments.filter((d) => d.partnerId === actor.id && d.status !== "rejected" && d.status !== "returned_to_warehouse"),
    [assignments, actor.id]
  );
  const active = mine.filter((d) => d.status !== "delivered");
  const done = mine.filter((d) => d.status === "delivered");

  return (
    <Panel title="My Assigned Deliveries" subtitle="Accept assignments, start delivery after warehouse handover, verify customer 4-digit code & collect COD." testId="delivery-hub">
      {heatStatus?.isHotDay && (
        <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
          HOT DAY MODE ({heatStatus.forecastMaxC}°C) · Keep beauty cool-boxes closed until door (max {heatStatus.boxMaxMinutes} min).
        </div>
      )}
      {active.length === 0 ? <EmptyNote>No active deliveries assigned to you right now.</EmptyNote> : (
        <ul className="space-y-3">
          {active.map((d) => {
            const o = orders.find((x) => x.id === d.orderId);
            if (!o) return null;
            const isCod = o.paymentMethod === "cod";
            return (
              <li key={d.id} className="space-y-2 rounded-xl border border-gray-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.address.area}, {o.address.pincode}
                    {o.amounts.heavy > 0 && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Heavy Load · +₹50 bonus
                      </span>
                    )}
                    {(o.items ?? []).some((it) => it.department === "beauty" || it.department === "food") && (
                      <span className="ml-1.5 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                        Handle Upright / Heat-Safe
                      </span>
                    )}
                    <p className="text-xs text-gray-500">
                      Packages: {d.packageIds.join(", ")} · {isCod ? `COD Collect: ${formatINR(o.amounts.finalPayable)}` : "Prepaid"}
                    </p>
                  </div>
                  <StatusPill status={o.status} />
                </div>

                {d.status === "assigned" && (
                  <div className="flex flex-wrap gap-2">
                    <SmallButton onClick={() => runAsync(() => acceptDeliveryAssignment(actor, d.id), `Accepted ${o.id}.`)}>Accept</SmallButton>
                    <SmallButton tone="danger" onClick={() => setRejectId(rejectId === d.id ? null : d.id)}>Reject</SmallButton>
                  </div>
                )}

                {(o.items ?? []).some((it) => it.department === "beauty") && (
                  <div className="flex flex-wrap gap-1.5 rounded-lg border border-sky-200 bg-sky-50/50 p-2 text-[11px]">
                    <SmallButton
                      tone="plain"
                      onClick={async () => {
                        const r = await riderOpenHeatBoxApi(o.id);
                        if (r.ok) toast(`Cool box opened for ${o.id} — timer started`);
                        else toast(r.error.message || "Failed");
                      }}
                    >
                      Open Cool Box
                    </SmallButton>
                    <SmallButton
                      tone="plain"
                      onClick={async () => {
                        const spot = window.prompt("Shaded drop spot (e.g. Shoe rack in shade):")?.trim();
                        if (!spot) return;
                        const r = await riderLeftAtDoorApi(o.id, { dropSpot: spot });
                        if (r.ok) toast(`Left at shaded spot: ${r.data.dropSpot}`);
                        else toast(r.error.message || "Customer consent required for leave-at-door");
                      }}
                    >
                      Left at Door
                    </SmallButton>
                    <SmallButton
                      tone="plain"
                      onClick={async () => {
                        const reason = window.prompt("Door check refusal reason (e.g. Lip balm softened):")?.trim();
                        if (!reason) return;
                        const r = await riderDoorRefusalApi(o.id, {
                          reason,
                          resolution: "refund_requested",
                        });
                        if (r.ok) toast(`Door refusal ${r.data.refusalCode} logged (priority refund requested)`);
                        else toast(r.error.message || "Failed");
                      }}
                    >
                      Door Refusal
                    </SmallButton>
                    <SmallButton
                      tone="plain"
                      onClick={async () => {
                        const r = await riderReturnToWarehouseApi(o.id, "Customer not home in hot weather");
                        if (r.ok) toast(`Scheduled return to warehouse (free re-delivery)`);
                        else toast(r.error.message || "Failed");
                      }}
                    >
                      Return to WH (Heat)
                    </SmallButton>
                  </div>
                )}

                {rejectId === d.id && (
                  <div className="flex gap-2">
                    <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton tone="danger" onClick={() => runAsync(() => rejectDeliveryAssignment(actor, d.id, rejectReason)).then((ok) => { if (ok) setRejectId(null); })}>Confirm Reject</SmallButton>
                  </div>
                )}

                {(o.status === "handed_over" || o.status === "reattempt_scheduled") && (
                  <div className="space-y-2">
                    {((
                      <div className="flex flex-wrap gap-2">
                        <SmallButton
                          tone="plain"
                          onClick={() =>
                            runAsync(
                              () => recordRiderPickupProofApi(o.id, { conditionOk: true }),
                              `Pickup proof recorded: Box OK for ${o.id}.`
                            )
                          }
                        >
                          Pickup: Box OK
                        </SmallButton>
                        <SmallButton
                          tone="danger"
                          onClick={() =>
                            runAsync(
                              () => recordRiderPickupProofApi(o.id, { conditionOk: false, notes: "Box damaged at pickup" }),
                              `Pickup proof recorded: Box Damaged for ${o.id}.`
                            )
                          }
                        >
                          Pickup: Box Damaged
                        </SmallButton>
                      </div>
                    ))}
                    <BigButton onClick={() => runAsync(() => startDelivery(actor, d.id), `Started delivery for ${o.id}. Customer can view 4-digit code.`)}>
                      <Truck className="h-4 w-4" aria-hidden /> Start Delivery
                    </BigButton>
                  </div>
                )}

                {o.status === "out_for_delivery" && (
                  <div className="space-y-2 rounded-xl bg-gray-50 p-2.5">
                    {((
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                        <div className="flex flex-wrap gap-1.5">
                          <SmallButton
                            tone="plain"
                            onClick={() =>
                              runAsync(
                                () => markRiderArrivedApi(o.id),
                                `Marked arrived at gate for ${o.id}. Customer notified.`
                              )
                            }
                          >
                            I&apos;m at the gate
                          </SmallButton>
                          <SmallButton
                            tone="plain"
                            onClick={() =>
                              runAsync(
                                () => recordOpenBoxDecisionApi(o.id, { accepted: true }),
                                `Open-box accepted for ${o.id}.`
                              )
                            }
                          >
                            Open-Box: Accept
                          </SmallButton>
                          <SmallButton
                            tone="danger"
                            onClick={() =>
                              runAsync(
                                () => recordOpenBoxDecisionApi(o.id, { accepted: false, notes: "Damaged during open-box check" }),
                                `Open-box rejected at door for ${o.id}.`
                              )
                            }
                          >
                            Open-Box: Reject
                          </SmallButton>
                          <SmallButton
                            tone="plain"
                            onClick={() => setExOpen((prev) => ({ ...prev, [o.id]: !prev[o.id] }))}
                          >
                            {exOpen[o.id] ? "Hide Exchange" : "Phone Exchange"}
                          </SmallButton>
                        </div>
                      </div>
                    ))}
                    {(exOpen[o.id]) && (
                      <div className="rounded-lg border border-emerald-200 bg-white p-2.5 space-y-2 text-xs">
                        <div className="font-bold text-[#085A2E]">Doorstep Phone Exchange Inspection</div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            value={exImei[o.id] ?? ""}
                            onChange={(e) => setExImei({ ...exImei, [o.id]: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                            placeholder="IMEI last 4 digits"
                            maxLength={4}
                            className="h-8 rounded-lg border border-gray-300 px-2 font-mono text-xs"
                          />
                          <input
                            type="number"
                            value={exRevised[o.id] ?? ""}
                            onChange={(e) => setExRevised({ ...exRevised, [o.id]: e.target.value })}
                            placeholder="Revised ₹ (optional)"
                            className="h-8 rounded-lg border border-gray-300 px-2 text-xs"
                          />
                        </div>
                        <label className="flex items-center gap-2 text-[11px] text-gray-700">
                          <input
                            type="checkbox"
                            checked={Boolean(exResetOk[o.id])}
                            onChange={(e) => setExResetOk({ ...exResetOk, [o.id]: e.target.checked })}
                          />
                          <span>Factory reset, Find My/Google signed out, SIM removed</span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <SmallButton
                            onClick={() =>
                              runAsync(
                                () =>
                                  riderInspectExchangeApi(o.id, {
                                    conditionMatch: !exRevised[o.id],
                                    revisedPaise: exRevised[o.id] ? Number(exRevised[o.id]) * 100 : null,
                                    reason: exRevised[o.id] ? "Condition mismatch at doorstep" : null,
                                    imeiLast4: exImei[o.id] ?? "0000",
                                  }),
                                `Exchange inspection submitted for ${o.id}.`
                              )
                            }
                          >
                            Submit Inspection
                          </SmallButton>
                          <SmallButton
                            tone="plain"
                            disabled={!exResetOk[o.id]}
                            onClick={() =>
                              runAsync(
                                () =>
                                  riderHandoverExchangeApi(o.id, {
                                    resetChecklist: {
                                      factoryReset: Boolean(exResetOk[o.id]),
                                      accountsRemoved: Boolean(exResetOk[o.id]),
                                    },
                                    photoKeys: [],
                                  }),
                                `Old phone handover completed for ${o.id}.`
                              )
                            }
                          >
                            Complete Handover
                          </SmallButton>
                        </div>
                      </div>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="text-xs font-bold text-gray-700">
                        4-digit Delivery Code
                        <input
                          value={codeInputs[d.id] ?? ""}
                          onChange={(e) => setCodeInputs({ ...codeInputs, [d.id]: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                          placeholder="Ask customer for 4-digit code"
                          maxLength={4}
                          className="mt-1 h-10 w-full rounded-lg border border-gray-300 bg-white px-3 font-mono text-sm"
                        />
                      </label>
                      {(isCod) && (
                        <label className="text-xs font-bold text-gray-700">
                          Collected as
                          <select
                            aria-label="COD payment mode"
                            value={codModes[d.id] ?? "cash"}
                            onChange={(e) => setCodModes({ ...codModes, [d.id]: e.target.value as "cash" | "upi" })}
                            className="mt-1 h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                          >
                            <option value="cash">Cash</option>
                            <option value="upi">UPI at the door</option>
                          </select>
                        </label>
                      )}
                      {isCod && (
                        <label className="text-xs font-bold text-gray-700">
                          Cash Collected (expected ₹{o.amounts.finalPayable})
                          <input
                            type="number"
                            value={cashInputs[d.id] ?? String(o.amounts.finalPayable)}
                            onChange={(e) => setCashInputs({ ...cashInputs, [d.id]: e.target.value })}
                            className="mt-1 h-10 w-full rounded-lg border border-gray-300 bg-white px-3 font-mono text-sm"
                          />
                        </label>
                      )}
                    </div>
                    {isCod && Number(cashInputs[d.id] ?? o.amounts.finalPayable) !== o.amounts.finalPayable && (
                      <input
                        value={diffReasons[d.id] ?? ""}
                        onChange={(e) => setDiffReasons({ ...diffReasons, [d.id]: e.target.value })}
                        placeholder="Reason for COD difference (required)"
                        className="h-9 w-full rounded-lg border border-amber-300 bg-amber-50 px-2 text-xs"
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50">
                        <span>{podUploading[d.id] ? "Uploading photo…" : "Take/attach photo (optional)"}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          capture="environment"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            setPodErrors((prev) => ({ ...prev, [d.id]: "" }));
                            setPodUploading((prev) => ({ ...prev, [d.id]: true }));
                            const res = await uploadImageApi("pod", file);
                            setPodUploading((prev) => ({ ...prev, [d.id]: false }));
                            if (!res.ok) {
                              setPodErrors((prev) => ({ ...prev, [d.id]: res.error.message }));
                              return;
                            }
                            setPodPhotos((prev) => ({
                              ...prev,
                              [d.id]: { objectKey: res.data.objectKey, thumbUrl: res.data.thumbUrl },
                            }));
                          }}
                        />
                      </label>
                      {podPhotos[d.id] && (
                        <div className="flex items-center gap-2">
                          <img src={podPhotos[d.id].thumbUrl} alt="Proof of delivery preview" className="h-10 w-10 rounded-lg object-cover border border-gray-200" />
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...podPhotos };
                              delete next[d.id];
                              setPodPhotos(next);
                            }}
                            className="text-xs font-semibold text-rose-700 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                      {podErrors[d.id] && <span className="text-xs font-semibold text-rose-700">{podErrors[d.id]}</span>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <BigButton
                        disabled={o.deliveryCodeLocked || Boolean(podUploading[d.id])}
                        onClick={() =>
                          runAsync(
                            () =>
                              verifyDeliveryCodeAndDeliver(actor, d.id, codeInputs[d.id] ?? "", {
                                cashCollected: isCod ? Number(cashInputs[d.id] ?? o.amounts.finalPayable) : undefined,
                                codDifferenceReason: diffReasons[d.id],
                                codMode: codModes[d.id],
                                photoRef: podPhotos[d.id]?.objectKey,
                              }),
                            `${o.id} delivered!`
                          )
                        }
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify Code &amp; Deliver
                      </BigButton>
                      <SmallButton tone="danger" onClick={() => setFailId(failId === d.id ? null : d.id)}>
                        Delivery Failed
                      </SmallButton>
                    </div>
                    {o.deliveryCodeLocked && (
                      <p className="text-xs font-bold text-rose-700">Code locked after 5 wrong attempts. Operations has been notified.</p>
                    )}
                    {failId === d.id && (
                      <div className="flex gap-2">
                        <select value={failReason} onChange={(e) => setFailReason(e.target.value)} className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs">
                          <option value="Customer no-show">Customer no-show</option>
                          <option value="Customer unavailable">Customer unavailable</option>
                          <option value="Customer refused">Refused at doorstep</option>
                          <option value="Address not found">Address not found</option>
                          <option value="Phone unreachable">Unreachable</option>
                          <option value="COD cash not ready">COD cash not ready</option>
                          <option value="Other">Other</option>
                        </select>
                        <SmallButton tone="danger" onClick={() => runAsync(() => failDelivery(actor, d.id, failReason)).then((ok) => { if (ok) setFailId(null); })}>
                          Confirm Fail
                        </SmallButton>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2"><ActionMessage msg={msg} /></div>
      {(morningRun.length > 0) && (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3" data-testid="morning-run-section">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
              Morning Basket Run (5–7 AM · {morningRun.length} stops)
            </h4>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
              Drop Photo · No OTP
            </span>
          </div>
          <ul className="mt-2 space-y-1.5">
            {morningRun.map((stop) => (
              <li key={stop.assignmentCode} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs border border-emerald-100">
                <div>
                  <strong className="font-mono">{stop.orderCode}</strong> · {stop.customerName} · {stop.area} ({stop.pincode})
                  <p className="text-[11px] text-gray-500">{stop.line1}</p>
                </div>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 font-semibold capitalize text-gray-700">
                  {stop.status.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {done.length > 0 && (
        <p className="mt-3 text-xs text-gray-600">Delivered ({done.length}): {done.slice(0, 5).map((d) => d.orderId).join(", ")}</p>
      )}
    </Panel>
  );
}

/* ───────────────────────── Admin: staff accounts ───────────────────────── */

export function StaffDirectoryPanel() {
  const gate = useGateStaff();
  const staff = useStaffByRole();
  const { msg, runAsync } = useHubAction();
  const actor = gate?.staff;

  return (
    <Panel
      title="Staff accounts"
      subtitle="Change a role (within the same portal) or switch an account off."
      testId="staff-directory"
      right={
        <SmallButton
          tone="plain"
          onClick={() => {
            if (window.confirm("Clear all orders, tasks, payments, cases, notifications & restore starting inventory?")) {
              void runAsync(() => resetAllActivityData(actor?.role ?? "super_admin"), "All activity data reset.");
            }
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset all activity data
        </SmallButton>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-gray-500"><tr><th className="py-1">Employee</th><th>Portal</th><th>Role</th><th>Status</th></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {staff.map((s) => {
              const portal = ROLES[s.role].portal;
              return (
                <tr key={s.employeeId} data-testid={`staff-row-${s.employeeId}`}>
                  <td className="py-2 pr-2"><span className="block font-semibold">{s.name}</span><span className="font-mono text-xs text-gray-500">{s.employeeId}</span></td>
                  <td className="text-xs">{PORTALS[portal].label}</td>
                  <td>
                    <select
                      aria-label={`Role for ${s.name}`}
                      value={s.role}
                      onChange={(e) => runAsync(() => updateStaffRole(actor?.role ?? "super_admin", s.employeeId, e.target.value as StaffRole), `${s.name} role updated.`)}
                      className="h-9 rounded-lg border border-gray-300 px-2 text-xs"
                    >
                      {ROLE_IDS.filter((r) => ROLES[r].portal === portal).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
                    </select>
                  </td>
                  <td>
                    <SmallButton
                      tone={s.active ? "plain" : "danger"}
                      aria-pressed={s.active}
                      onClick={() => runAsync(() => toggleStaffActive(actor?.employeeId ?? "ADM-001", actor?.role ?? "super_admin", s.employeeId, !s.active), `${s.name} ${s.active ? "switched off" : "switched on"}.`)}
                    >
                      {s.active ? "On · switch off" : "Off · switch on"}
                    </SmallButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2"><ActionMessage msg={msg} /></div>
    </Panel>
  );
}

/** Renders children only when the signed-in role has the permission. */
export function IfCan({ perm, children }: { perm: Permission; children: React.ReactNode }) {
  const gate = useGateStaff();
  return gate && hasPermission(gate.staff.role, perm) ? <>{children}</> : null;
}
