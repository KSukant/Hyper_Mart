"use client";
/** One workspace for every warehouse floor role. What it shows depends on who signed in:
 *  picker → pick tasks, packer → pack tasks, quality checker → parcel checks + return inspection,
 *  inventory officer → stock counts. Tasks come from the manager's assignments in the shared hub. */
import { useState } from "react";
import { ClipboardCheck, PackageCheck, ScanLine, Boxes, CheckCircle2, Circle } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import { StaffGate, StaffBadge } from "@/components/hub/StaffGate";
import { ReturnInspection } from "@/components/hub/ReturnInspection";
import { StockDesk } from "@/components/hub/StockDesk";
import { Empty, OrderItems, Panel, Stat, StageBadge, btnCls, inputCls, report, timeAgo } from "@/components/hub/ui";
import { useHub, lineKey, productName, type HubOrder } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import { ROLES, type StaffMember } from "@/lib/staff";
import { getWarehouse } from "@/lib/catalog";

const ICON = { picker: ScanLine, packer: PackageCheck, quality_checker: ClipboardCheck, inventory_officer: Boxes } as const;

function TaskCard({ o, children }: { o: HubOrder; children: React.ReactNode }) {
  return (
    <li className="rounded-2xl border border-neutral-200 bg-white p-4" data-testid="task-card">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-extrabold text-neutral-900">{o.id}</p>
          <p className="text-xs text-neutral-500">{o.customerName} · placed {timeAgo(o.placedAt)}{o.payment.method === "cod" ? " · COD" : ""}</p>
        </div>
        <StageBadge stage={o.fulfilment.stage} />
      </div>
      {children}
    </li>
  );
}

function PickTask({ o, me }: { o: HubOrder; me: StaffMember }) {
  const [tote, setTote] = useState("");
  const hub = useHub.getState;
  if (o.fulfilment.stage === "awaiting_pick")
    return (
      <TaskCard o={o}>
        <OrderItems order={o} />
        <button className={`${btnCls()} mt-3`} onClick={() => report(hub().startPick(o.id, me), `Picking ${o.id}`)}>Start picking</button>
      </TaskCard>
    );
  const picked = o.fulfilment.pickedLines;
  return (
    <TaskCard o={o}>
      <p className="mb-2 text-xs font-semibold text-neutral-500">Tap each item as you scan it ({picked.length}/{o.lines.length})</p>
      <ul className="space-y-1.5">
        {o.lines.map((l) => {
          const k = lineKey(l), done = picked.includes(k);
          return (
            <li key={k}>
              <button onClick={() => hub().togglePickLine(o.id, k, me)} className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm ring-1 ${done ? "bg-emerald-50 ring-emerald-200" : "bg-white ring-neutral-200"}`}>
                <span className="flex items-center gap-2">{done ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-neutral-300" />}{productName(l.productId)}</span>
                <span className="font-bold">× {l.qty}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={tote} onChange={(e) => setTote(e.target.value)} placeholder="Tote no. e.g. T-14" className={`${inputCls} w-40`} />
        <button className={btnCls()} disabled={picked.length < o.lines.length} onClick={() => report(hub().completePick(o.id, tote, me), `${o.id} picked — sent to packing`)}>Finish pick</button>
      </div>
    </TaskCard>
  );
}

function PackTask({ o, me }: { o: HubOrder; me: StaffMember }) {
  const hub = useHub.getState;
  return (
    <TaskCard o={o}>
      {o.fulfilment.toteId && <p className="mb-2 text-xs font-semibold text-neutral-500">From tote {o.fulfilment.toteId}</p>}
      {o.fulfilment.qcNote && o.fulfilment.stage === "awaiting_pack" && <p className="mb-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">QC sent this back: {o.fulfilment.qcNote}</p>}
      <OrderItems order={o} />
      {o.gift && <p className="mt-2 text-xs font-semibold text-violet-700">Gift wrap requested</p>}
      {o.fulfilment.stage === "awaiting_pack"
        ? <button className={`${btnCls()} mt-3`} onClick={() => report(hub().startPack(o.id, me), `Packing ${o.id}`)}>Start packing</button>
        : <button className={`${btnCls()} mt-3`} onClick={() => report(hub().completePack(o.id, me), `${o.id} packed and labelled — sent to QC`)}>Sealed and labelled</button>}
    </TaskCard>
  );
}

function QcTask({ o, me }: { o: HubOrder; me: StaffMember }) {
  const [note, setNote] = useState("");
  const hub = useHub.getState;
  return (
    <TaskCard o={o}>
      <p className="mb-2 text-xs font-semibold text-neutral-500">Label {o.fulfilment.awb} · packed by {useHub.getState().staff.find((s) => s.id === o.fulfilment.packerId)?.name ?? "—"}</p>
      <OrderItems order={o} />
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (needed to fail)" className={`${inputCls} min-w-0 flex-1`} />
        <button className={btnCls()} onClick={() => report(hub().qcDecision(o.id, true, note, me), `${o.id} passed — ready to ship`)}>Pass</button>
        <button className={btnCls("danger")} onClick={() => report(hub().qcDecision(o.id, false, note, me), `${o.id} sent back to packing`)}>Fail</button>
      </div>
    </TaskCard>
  );
}

function Workspace({ me }: { me: StaffMember }) {
  const orders = useHub((s) => s.orders);
  const role = me.role as keyof typeof ICON;
  const Icon = ICON[role] ?? Boxes;
  const wh = me.warehouseId ?? "wh-cbe-01";
  const mine = (slot: "pickerId" | "packerId" | "qcId", stages: string[]) =>
    orders.filter((o) => o.warehouseId === wh && o.fulfilment[slot] === me.id && stages.includes(o.fulfilment.stage));

  const pick = mine("pickerId", ["awaiting_pick", "picking"]);
  const pack = mine("packerId", ["awaiting_pack", "packing"]);
  const qc = mine("qcId", ["awaiting_qc"]);
  const ORDER = ["awaiting_pick", "picking", "awaiting_pack", "packing", "awaiting_qc", "ready_to_ship", "out_for_delivery", "delivery_failed", "delivered"];
  const past = (slot: "pickerId" | "packerId" | "qcId", after: string) =>
    orders.filter((o) => o.fulfilment[slot] === me.id && ORDER.indexOf(o.fulfilment.stage) > ORDER.indexOf(after)).length;
  const doneToday = role === "picker" ? past("pickerId", "picking") : role === "packer" ? past("packerId", "packing") : past("qcId", "awaiting_qc");

  return (
    <div className="min-h-screen bg-[#F0F2F5]">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-[#033129] px-4 py-3 sm:px-6">
        <Logo light size="sm" variant="compact" href="/warehouse/worker" subtitle="Warehouse floor" />
        <div className="rounded-xl bg-white px-2 py-1"><StaffBadge portal="warehouse" /></div>
      </header>
      <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-[#033129] text-[#C6F04A]"><Icon className="h-6 w-6" /></div>
          <div>
            <h1 className="text-2xl font-extrabold text-neutral-900">{ROLES[me.role].label} workspace</h1>
            <p className="text-sm text-neutral-500">{getWarehouse(wh)?.name ?? wh} · {ROLES[me.role].description}</p>
          </div>
        </div>

        {role === "picker" && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="To pick" value={pick.length} tone={pick.length ? "amber" : "green"} /><Stat label="Orders handled" value={doneToday} /></div>
            <Panel title="My pick tasks" subtitle="Assigned to you by the warehouse manager">
              {pick.length ? <ul className="space-y-3">{pick.map((o) => <PickTask key={o.id} o={o} me={me} />)}</ul> : <Empty>No pick tasks right now. New ones appear here as soon as the manager assigns them.</Empty>}
            </Panel>
          </>
        )}
        {role === "packer" && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="To pack" value={pack.length} tone={pack.length ? "amber" : "green"} /><Stat label="Orders handled" value={doneToday} /></div>
            <Panel title="My pack tasks" subtitle="Picked orders waiting at your station">
              {pack.length ? <ul className="space-y-3">{pack.map((o) => <PackTask key={o.id} o={o} me={me} />)}</ul> : <Empty>Nothing to pack. Picked orders assigned to you will appear here.</Empty>}
            </Panel>
          </>
        )}
        {role === "quality_checker" && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="Parcels to check" value={qc.length} tone={qc.length ? "amber" : "green"} /><Stat label="Orders handled" value={doneToday} /></div>
            <Panel title="Parcel checks" subtitle="Packed parcels assigned to you">
              {qc.length ? <ul className="space-y-3">{qc.map((o) => <QcTask key={o.id} o={o} me={me} />)}</ul> : <Empty>No parcels waiting for your check.</Empty>}
            </Panel>
            <Panel title="Returned items to inspect" subtitle="Passing an item restocks it and sends the refund to Finance">
              <ReturnInspection actor={me} warehouseId={wh} />
            </Panel>
          </>
        )}
        {role === "inventory_officer" && (
          <Panel title="Stock counts" subtitle="Correct the on-hand count after a count, damage or delivery. The shop updates at once.">
            <StockDesk actor={me} warehouseId={wh} />
          </Panel>
        )}
      </main>
    </div>
  );
}

function WorkerHome() {
  const me = useStaffUser("warehouse");
  return me ? <Workspace me={me} /> : null;
}

export default function WarehouseWorkerPage() {
  return <StaffGate portal="warehouse"><WorkerHome /></StaffGate>;
}
