"use client";
/** The warehouse manager's live board: every order of this warehouse by stage, with the picker,
 *  packer and quality checker assigned to it. Assigning someone puts the task in their workspace. */
import { useState } from "react";
import Link from "next/link";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { Badge, Empty, OrderItems, PageHead, Panel, StaffSelect, StageBadge, Stat, report, timeAgo } from "@/components/hub/ui";
import { useHub, staffName, type FulfilmentStage, type HubOrder } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import type { StaffMember } from "@/lib/staff";

const LANES: { id: string; label: string; stages: FulfilmentStage[] }[] = [
  { id: "pick", label: "Picking", stages: ["awaiting_pick", "picking"] },
  { id: "pack", label: "Packing", stages: ["awaiting_pack", "packing"] },
  { id: "qc", label: "Quality check", stages: ["awaiting_qc"] },
  { id: "ship", label: "Ready to ship", stages: ["ready_to_ship"] },
  { id: "road", label: "With delivery", stages: ["out_for_delivery", "delivery_failed"] },
  { id: "wait", label: "Waiting for Ops release", stages: ["awaiting_release"] },
];

const SLOT_OPEN: Record<"pickerId" | "packerId" | "qcId", FulfilmentStage[]> = {
  pickerId: ["awaiting_release", "awaiting_pick"],
  packerId: ["awaiting_release", "awaiting_pick", "picking", "awaiting_pack"],
  qcId: ["awaiting_release", "awaiting_pick", "picking", "awaiting_pack", "packing", "awaiting_qc"],
};

function Assign({ o, slot, me }: { o: HubOrder; slot: "pickerId" | "packerId" | "qcId"; me: StaffMember }) {
  const staff = useHub((s) => s.staff);
  const role = slot === "pickerId" ? "picker" : slot === "packerId" ? "packer" : "quality_checker";
  if (!SLOT_OPEN[slot].includes(o.fulfilment.stage)) return <span className="text-xs font-semibold text-neutral-600">{staffName(staff, o.fulfilment[slot])}</span>;
  return (
    <StaffSelect staff={staff} role={role} warehouseId={o.warehouseId} value={o.fulfilment[slot]}
      onChange={(id) => report(useHub.getState().assignStaff(o.id, slot, id, me), `${o.id}: ${staffName(staff, id)} assigned`)} />
  );
}

function Board() {
  const me = useStaffUser("warehouse")!;
  const all = useHub((s) => s.orders);
  const orders = all.filter((o) => o.warehouseId === (me.warehouseId ?? "wh-cbe-01"));
  const [lane, setLane] = useState("pick");
  const current = LANES.find((l) => l.id === lane)!;
  const rows = orders.filter((o) => current.stages.includes(o.fulfilment.stage));
  const unassigned = orders.filter((o) => (o.fulfilment.stage === "awaiting_pick" && !o.fulfilment.pickerId) || (o.fulfilment.stage === "awaiting_pack" && !o.fulfilment.packerId) || (o.fulfilment.stage === "awaiting_qc" && !o.fulfilment.qcId)).length;

  return (
    <div className="space-y-6">
      <PageHead title="Fulfilment board" subtitle="Assign pickers, packers and quality checkers. Their workspaces update instantly." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Needs someone assigned" value={unassigned} tone={unassigned ? "red" : "green"} />
        <Stat label="In picking" value={orders.filter((o) => ["awaiting_pick", "picking"].includes(o.fulfilment.stage)).length} />
        <Stat label="In packing / QC" value={orders.filter((o) => ["awaiting_pack", "packing", "awaiting_qc"].includes(o.fulfilment.stage)).length} />
        <Stat label="Ready to hand over" value={orders.filter((o) => o.fulfilment.stage === "ready_to_ship").length} tone="green" />
      </div>
      <div className="flex flex-wrap gap-2">
        {LANES.map((l) => {
          const n = orders.filter((o) => l.stages.includes(o.fulfilment.stage)).length;
          return (
            <button key={l.id} onClick={() => setLane(l.id)} className={`rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 ${lane === l.id ? "bg-[#033129] text-white ring-[#033129]" : "bg-white text-neutral-700 ring-neutral-200"}`}>
              {l.label} <span className="ml-1 opacity-70">{n}</span>
            </button>
          );
        })}
      </div>
      <Panel title={current.label} subtitle={lane === "ship" ? "Hand these to a delivery partner on the Courier Handover page." : lane === "wait" ? "Operations releases these to the floor. You can assign staff in advance." : undefined}
        right={lane === "ship" ? <Link href="/warehouse/courier" className="text-xs font-bold text-[#087A4A]">Open handover →</Link> : undefined}>
        {rows.length === 0 ? <Empty>No orders in this stage.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wider text-neutral-500">
                <tr><th className="pb-2">Order</th><th className="pb-2">Items</th><th className="pb-2">Stage</th><th className="pb-2">Picker</th><th className="pb-2">Packer</th><th className="pb-2">QC</th></tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((o) => (
                  <tr key={o.id} data-testid="board-row">
                    <td className="py-3 pr-3">
                      <Link href={`/warehouse/orders/${o.id}`} className="font-bold text-[#087A4A] hover:underline">{o.id}</Link>
                      <p className="text-xs text-neutral-500">{o.customerName} · {timeAgo(o.placedAt)} {o.payment.method === "cod" && <Badge tone="amber">COD</Badge>}</p>
                    </td>
                    <td className="py-3 pr-3"><OrderItems order={o} compact /></td>
                    <td className="py-3 pr-3"><StageBadge stage={o.fulfilment.stage} />{o.fulfilment.qcNote && o.fulfilment.stage === "awaiting_pack" && <p className="mt-1 text-[11px] text-rose-700">QC: {o.fulfilment.qcNote}</p>}</td>
                    <td className="py-3 pr-3"><Assign o={o} slot="pickerId" me={me} /></td>
                    <td className="py-3 pr-3"><Assign o={o} slot="packerId" me={me} /></td>
                    <td className="py-3"><Assign o={o} slot="qcId" me={me} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {lane === "pick" && rows.length > 0 && (
        <Panel title="What happens next">
          <OrderFlowNote />
        </Panel>
      )}
    </div>
  );
}

function OrderFlowNote() {
  return (
    <ol className="grid gap-2 text-xs text-neutral-600 sm:grid-cols-4">
      <li><b className="text-neutral-900">1. Picker</b> scans each item into a tote.</li>
      <li><b className="text-neutral-900">2. Packer</b> seals the parcel and prints the label.</li>
      <li><b className="text-neutral-900">3. Quality checker</b> passes it, or sends it back with a note.</li>
      <li><b className="text-neutral-900">4. You</b> hand it to a delivery partner.</li>
    </ol>
  );
}

export default function FulfilmentBoardPage() {
  return <WarehouseManagerShell title="Fulfilment Board"><Board /></WarehouseManagerShell>;
}
