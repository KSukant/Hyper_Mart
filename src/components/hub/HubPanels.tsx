"use client";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { RotateCcw, Truck } from "lucide-react";
import { useHub, type HubOrder } from "@/store/hub";
import { useOrders } from "@/store";
import { ROLES, ROLE_IDS, PORTALS, hasPermission, staffList, type Permission, type StaffMember, type StaffRole } from "@/lib/staff";
import { useGateStaff } from "./StaffGate";
import { useStaffSession } from "@/store/staffSession";
import { ActionMessage, BigButton, EmptyNote, Panel, SmallButton, StatusPill, fmtTime, useHubAction } from "./ui";

const PAGE = 50;

/** Shows the first PAGE rows and adds more on demand, so long lists stay fast. */
function usePaged<T>(rows: T[]) {
  const [limit, setLimit] = useState(PAGE);
  return { rows: rows.slice(0, limit), more: rows.length > limit ? () => setLimit((l) => l + PAGE) : null, total: rows.length };
}

function MoreButton({ more, shown, total }: { more: (() => void) | null; shown: number; total: number }) {
  if (!more) return null;
  return (
    <div className="mt-3 text-center">
      <SmallButton tone="plain" onClick={more}>Load more ({shown} of {total})</SmallButton>
    </div>
  );
}

function useStaffByRole() {
  const overrides = useStaffSession((s) => s.overrides);
  return useMemo(() => staffList(overrides), [overrides]);
}

const nameOf = (list: StaffMember[], id?: string) => (id ? list.find((s) => s.employeeId === id)?.name ?? id : "—");

/* ───────────────────────── Operations: release shop orders ───────────────────────── */

export function OpsReleasePanel() {
  const shopOrders = useOrders((s) => s.orders);
  const { orders, ingestShopOrders, releaseOrder } = useHub(
    useShallow((s) => ({ orders: s.orders, ingestShopOrders: s.ingestShopOrders, releaseOrder: s.releaseOrder })),
  );
  const { msg, run } = useHubAction();

  // Pick up shop orders placed in this browser that the pipeline hasn't seen yet.
  useEffect(() => { ingestShopOrders(shopOrders); }, [shopOrders, ingestShopOrders]);

  const waiting = useMemo(() => orders.filter((o) => o.status === "placed"), [orders]);
  const paged = usePaged(orders);

  return (
    <Panel title="Shop orders → warehouse" subtitle="Release new shop orders to Coimbatore (wh-cbe-01). Live across tabs." testId="ops-release">
      {waiting.length === 0 ? (
        <EmptyNote>No new shop orders waiting. Place one in the shop and it appears here.</EmptyNote>
      ) : (
        <ul className="divide-y divide-gray-100">
          {waiting.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm"><strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.lines.length} lines · {fmtTime(o.placedAt)}</span>
              <SmallButton onClick={() => run(() => releaseOrder(o.id), `${o.id} released to the warehouse.`)}>Release</SmallButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ActionMessage msg={msg} /></div>
      {orders.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-bold text-gray-700">All pipeline orders ({orders.length})</summary>
          <ul className="mt-2 divide-y divide-gray-100 text-sm">
            {paged.rows.map((o) => (
              <li key={o.id} className="flex items-center justify-between py-1.5"><span className="font-mono text-xs">{o.id}</span><StatusPill status={o.status} /></li>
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
  const { orders, assignStaff, handOver } = useHub(useShallow((s) => ({ orders: s.orders, assignStaff: s.assignStaff, handOver: s.handOver })));
  const staff = useStaffByRole();
  const { msg, run } = useHubAction();

  const toAssign = useMemo(() => orders.filter((o) => o.status === "released" || o.status === "qc_failed"), [orders]);
  const toHandOver = useMemo(() => orders.filter((o) => o.status === "qc_passed"), [orders]);
  const inProgress = useMemo(
    () => orders.filter((o) => ["assigned", "picking", "picked", "packed", "qc_hold", "handed_over"].includes(o.status)),
    [orders],
  );
  const paged = usePaged(inProgress);

  return (
    <Panel title="Live order pipeline" subtitle="Assign staff, then hand parcels that passed QC to delivery." testId="manager-pipeline">
      <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-gray-500">To assign ({toAssign.length})</h3>
      {toAssign.length === 0 ? <EmptyNote>Nothing waiting. Operations releases shop orders to you.</EmptyNote> : (
        <div className="space-y-2">{toAssign.map((o) => <AssignRow key={o.id} o={o} staff={staff} onAssign={(a) => run(() => assignStaff(o.id, a), `Staff assigned to ${o.id}.`)} />)}</div>
      )}

      <h3 className="mb-2 mt-4 text-xs font-black uppercase tracking-wider text-gray-500">Ready to hand over ({toHandOver.length})</h3>
      {toHandOver.length === 0 ? <EmptyNote>No parcels have passed QC yet.</EmptyNote> : (
        <ul className="divide-y divide-gray-100">
          {toHandOver.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm"><strong className="font-mono">{o.id}</strong> · {o.packaging} · QC by {nameOf(staff, o.qc)}</span>
              <SmallButton onClick={() => run(() => handOver(o.id), `${o.id} handed to delivery.`)}><Truck className="h-3.5 w-3.5" aria-hidden /> Hand over</SmallButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ActionMessage msg={msg} /></div>

      {inProgress.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 text-xs font-black uppercase tracking-wider text-gray-500">In progress ({inProgress.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-gray-500"><tr><th className="py-1">Order</th><th>Status</th><th>Picker</th><th>Packer</th><th>QC</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {paged.rows.map((o) => (
                  <tr key={o.id}>
                    <td className="py-1.5 font-mono">{o.id}</td>
                    <td><StatusPill status={o.status} /></td>
                    <td>{nameOf(staff, o.picker)}</td><td>{nameOf(staff, o.packer)}</td><td>{nameOf(staff, o.qc)}{o.qcReason ? ` (${o.qcReason})` : ""}</td>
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

function AssignRow({ o, staff, onAssign }: { o: HubOrder; staff: StaffMember[]; onAssign: (a: { picker: string; packer: string; qc: string }) => void }) {
  const pick = (role: StaffRole) => staff.filter((s) => s.role === role && s.active);
  const [picker, setPicker] = useState(o.picker ?? pick("picker")[0]?.employeeId ?? "");
  const [packer, setPacker] = useState(o.packer ?? pick("packer")[0]?.employeeId ?? "");
  const [qc, setQc] = useState(o.qc ?? pick("quality_checker")[0]?.employeeId ?? "");
  const sel = (label: string, value: string, set: (v: string) => void, role: StaffRole) => (
    <label className="text-xs font-bold text-gray-700">
      {label}
      <select value={value} onChange={(e) => set(e.target.value)} className="mt-0.5 block h-9 w-full rounded-lg border border-gray-300 px-2 text-xs font-normal">
        <option value="">Choose…</option>
        {pick(role).map((s) => <option key={s.employeeId} value={s.employeeId}>{s.name} ({s.employeeId})</option>)}
      </select>
    </label>
  );
  return (
    <div className="rounded-xl border border-gray-200 p-3" data-testid="assign-row">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm"><strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.lines.length} lines</span>
        <StatusPill status={o.status} />
      </div>
      {o.status === "qc_failed" && o.qcReason && <p className="mb-2 text-xs font-semibold text-rose-700">QC failed: {o.qcReason}</p>}
      <div className="grid gap-2 sm:grid-cols-4 sm:items-end">
        {sel("Picker", picker, setPicker, "picker")}
        {sel("Packer", packer, setPacker, "packer")}
        {sel("QC", qc, setQc, "quality_checker")}
        <SmallButton onClick={() => onAssign({ picker, packer, qc })}>Assign</SmallButton>
      </div>
    </div>
  );
}

export function AdjustmentApprovalsPanel() {
  const { adjustments, decideAdjustment } = useHub(useShallow((s) => ({ adjustments: s.adjustments, decideAdjustment: s.decideAdjustment })));
  const pending = useMemo(() => adjustments.filter((a) => a.status === "pending"), [adjustments]);
  const { msg, run } = useHubAction();
  return (
    <Panel title="Stock adjustments to approve" subtitle="Recorded by inventory officers. Stock changes only after approval." testId="adjustment-approvals">
      {pending.length === 0 ? <EmptyNote>No adjustments waiting.</EmptyNote> : (
        <ul className="divide-y divide-gray-100">
          {pending.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>{a.name} · <strong>{a.delta > 0 ? "+" : ""}{a.delta}</strong> · {a.reason} · by {a.by}</span>
              <span className="flex gap-2">
                <SmallButton onClick={() => run(() => decideAdjustment(a.id, true), "Approved.")}>Approve</SmallButton>
                <SmallButton tone="plain" onClick={() => run(() => decideAdjustment(a.id, false), "Rejected.")}>Reject</SmallButton>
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
  const orders = useHub((s) => s.orders);
  const team = useMemo(() => staff.filter((s) => ROLES[s.role].portal === "warehouse"), [staff]);
  const load = useMemo(() => {
    const m: Record<string, number> = {};
    for (const o of orders) {
      if (o.status === "assigned" || o.status === "picking") m[o.picker ?? ""] = (m[o.picker ?? ""] ?? 0) + 1;
      if (o.status === "picked") m[o.packer ?? ""] = (m[o.packer ?? ""] ?? 0) + 1;
      if (o.status === "packed" || o.status === "qc_hold") m[o.qc ?? ""] = (m[o.qc ?? ""] ?? 0) + 1;
    }
    return m;
  }, [orders]);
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
  const audit = useHub((s) => s.audit);
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q.trim().toLowerCase());
  const rows = useMemo(
    () => (dq ? audit.filter((a) => `${a.employeeId} ${a.role} ${a.action} ${a.record} ${a.detail ?? ""}`.toLowerCase().includes(dq)) : audit),
    [audit, dq],
  );
  const paged = usePaged(rows);
  return (
    <Panel title={title} subtitle="Every staff action: who, role, what, which record and when." testId="audit-log"
      right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" aria-label="Filter audit log" className="h-9 w-48 rounded-lg border border-gray-300 px-2 text-xs" />}>
      {rows.length === 0 ? <EmptyNote>No staff actions recorded yet.</EmptyNote> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-gray-500"><tr><th className="py-1">Time</th><th>Employee</th><th>Role</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {paged.rows.map((a) => (
                <tr key={a.id} data-testid="audit-row">
                  <td className="whitespace-nowrap py-1.5 pr-2">{fmtTime(a.at)}</td>
                  <td className="font-mono">{a.employeeId}</td><td>{a.role}</td><td className="font-semibold">{a.action}</td>
                  <td className="font-mono">{a.record}</td><td className="text-gray-600">{a.detail}</td>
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

/* ───────────────────────── Delivery ───────────────────────── */

export function DeliveryHubPanel() {
  const { orders, markDelivered } = useHub(useShallow((s) => ({ orders: s.orders, markDelivered: s.markDelivered })));
  const { msg, run } = useHubAction();
  const toDeliver = useMemo(() => orders.filter((o) => o.status === "handed_over"), [orders]);
  const done = useMemo(() => orders.filter((o) => o.status === "delivered").slice(0, 5), [orders]);
  return (
    <Panel title="Parcels handed to you" subtitle="From the Coimbatore warehouse. Mark each one when it reaches the customer." testId="delivery-hub">
      {toDeliver.length === 0 ? <EmptyNote>No parcels waiting. The warehouse manager hands them over after QC.</EmptyNote> : (
        <ul className="space-y-2">
          {toDeliver.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 p-3">
              <span className="text-sm"><strong className="font-mono">{o.id}</strong> · {o.customerName} · {o.packaging}</span>
              <BigButton onClick={() => run(() => markDelivered(o.id), `${o.id} delivered.`)}>Mark delivered</BigButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ActionMessage msg={msg} /></div>
      {done.length > 0 && (
        <p className="mt-3 text-xs text-gray-600">Recently delivered: {done.map((o) => o.id).join(", ")}</p>
      )}
    </Panel>
  );
}

/* ───────────────────────── Admin: staff accounts ───────────────────────── */

export function StaffDirectoryPanel() {
  const staff = useStaffByRole();
  const { setStaffRole, setStaffActive, resetDemoData } = useHub(
    useShallow((s) => ({ setStaffRole: s.setStaffRole, setStaffActive: s.setStaffActive, resetDemoData: s.resetDemoData })),
  );
  const { msg, run } = useHubAction();
  return (
    <Panel
      title="Staff accounts"
      subtitle="Change a role (within the same portal) or switch an account off. Takes effect the next time that person opens a page."
      testId="staff-directory"
      right={
        <SmallButton tone="plain" onClick={() => { if (window.confirm("Reset all staff edits, orders, stock and the audit log to the demo start?")) run(() => resetDemoData(), "Demo data reset."); }}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset demo data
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
                      onChange={(e) => run(() => setStaffRole(s.employeeId, e.target.value as StaffRole), `${s.name} is now ${ROLES[e.target.value as StaffRole].label}.`)}
                      className="h-9 rounded-lg border border-gray-300 px-2 text-xs"
                    >
                      {ROLE_IDS.filter((r) => ROLES[r].portal === portal).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
                    </select>
                  </td>
                  <td>
                    <SmallButton
                      tone={s.active ? "plain" : "danger"}
                      aria-pressed={s.active}
                      onClick={() => run(() => setStaffActive(s.employeeId, !s.active), `${s.name} switched ${s.active ? "off" : "on"}.`)}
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

/** Renders children only when the signed-in role has the permission. (The store re-checks.) */
export function IfCan({ perm, children }: { perm: Permission; children: React.ReactNode }) {
  const gate = useGateStaff();
  return gate && hasPermission(gate.staff.role, perm) ? <>{children}</> : null;
}
