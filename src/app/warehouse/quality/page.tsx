"use client";
/** Parcels waiting for a quality check, who is checking them, and the latest decisions. */
import Link from "next/link";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { Badge, Empty, OrderItems, PageHead, Panel, StaffSelect, Stat, report, timeAgo } from "@/components/hub/ui";
import { useHub, staffName } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";

function QcQueue() {
  const me = useStaffUser("warehouse")!;
  const staff = useHub((s) => s.staff);
  const audit = useHub((s) => s.audit);
  const orders = useHub((s) => s.orders).filter((o) => o.warehouseId === (me.warehouseId ?? "wh-cbe-01"));
  const queue = orders.filter((o) => o.fulfilment.stage === "awaiting_qc");
  const decisions = audit.filter((a) => a.action.startsWith("QC ")).slice(0, 10);
  return (
    <div className="space-y-6">
      <PageHead title="QC queue" subtitle="Packed parcels wait here until a quality checker passes them or sends them back to packing." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Waiting for QC" value={queue.length} tone={queue.length ? "amber" : "green"} />
        <Stat label="Without a checker" value={queue.filter((o) => !o.fulfilment.qcId).length} tone="red" />
        <Stat label="Passed" value={decisions.filter((d) => d.action === "QC passed").length} tone="green" />
        <Stat label="Sent back" value={decisions.filter((d) => d.action !== "QC passed").length} />
      </div>
      <Panel title="Waiting for a check">
        {queue.length === 0 ? <Empty>No parcels waiting.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {queue.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <Link href={`/warehouse/orders/${o.id}`} className="text-sm font-bold text-[#087A4A]">{o.id}</Link> <span className="text-xs text-neutral-500">· {o.fulfilment.awb} · packed by {staffName(staff, o.fulfilment.packerId)}</span>
                  <div><OrderItems order={o} compact /></div>
                </div>
                <StaffSelect staff={staff} role="quality_checker" warehouseId={o.warehouseId} value={o.fulfilment.qcId}
                  onChange={(id) => report(useHub.getState().assignStaff(o.id, "qcId", id, me), `${staffName(staff, id)} will check ${o.id}`)} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Latest decisions">
        {decisions.length === 0 ? <Empty>No QC decisions yet.</Empty> : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {decisions.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{d.ref}</b> · {d.actorName}{d.details && d.details !== "QC passed" ? ` — ${d.details}` : ""}</span>
                <span className="flex items-center gap-2 text-xs text-neutral-500">{timeAgo(d.at)} {d.action === "QC passed" ? <Badge tone="green">Passed</Badge> : <Badge tone="red">Sent back</Badge>}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export default function QualityPage() {
  return <WarehouseManagerShell title="QC Queue"><QcQueue /></WarehouseManagerShell>;
}
