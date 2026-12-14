"use client";
/** Hand QC-passed parcels to a delivery partner, and follow what is on the road. */
import { useState } from "react";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { Badge, Empty, OrderItems, PageHead, Panel, StaffSelect, StageBadge, Stat, btnCls, report, timeAgo } from "@/components/hub/ui";
import { useHub, staffName, type HubOrder } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import type { StaffMember } from "@/lib/staff";

function HandoverRow({ o, me }: { o: HubOrder; me: StaffMember }) {
  const staff = useHub((s) => s.staff);
  const [partner, setPartner] = useState("");
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 p-4" data-testid="handover-row">
      <div>
        <p className="text-sm font-extrabold">{o.id} <span className="font-semibold text-neutral-400">· {o.fulfilment.awb}</span> {o.payment.method === "cod" && <Badge tone="amber">Collect ₹{o.charges.total}</Badge>}</p>
        <OrderItems order={o} compact />
        <p className="text-xs text-neutral-500">{o.customerName} · {o.address.city} · QC by {staffName(staff, o.fulfilment.qcId)}</p>
      </div>
      <div className="flex gap-2">
        <StaffSelect staff={staff} role="delivery_partner" warehouseId={o.warehouseId} value={partner} onChange={setPartner} placeholder="Delivery partner…" />
        <button className={btnCls()} disabled={!partner} onClick={() => report(useHub.getState().handOver(o.id, partner, me), `${o.id} handed to ${staffName(staff, partner)}`)}>Hand over</button>
      </div>
    </li>
  );
}

function Handover() {
  const me = useStaffUser("warehouse")!;
  const staff = useHub((s) => s.staff);
  const orders = useHub((s) => s.orders).filter((o) => o.warehouseId === (me.warehouseId ?? "wh-cbe-01"));
  const ready = orders.filter((o) => o.fulfilment.stage === "ready_to_ship");
  const road = orders.filter((o) => ["out_for_delivery", "delivery_failed"].includes(o.fulfilment.stage));
  const delivered = orders.filter((o) => o.fulfilment.stage === "delivered").slice(0, 8);
  return (
    <div className="space-y-6">
      <PageHead title="Courier handover" subtitle="Only parcels that passed quality check can leave the building." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Ready to hand over" value={ready.length} tone={ready.length ? "amber" : "green"} />
        <Stat label="On the road" value={road.filter((o) => o.fulfilment.stage === "out_for_delivery").length} />
        <Stat label="Failed attempts" value={road.filter((o) => o.fulfilment.stage === "delivery_failed").length} tone="red" />
        <Stat label="Delivered" value={orders.filter((o) => o.fulfilment.stage === "delivered").length} tone="green" />
      </div>
      <Panel title="Ready to hand over">
        {ready.length ? <ul className="space-y-3">{ready.map((o) => <HandoverRow key={o.id} o={o} me={me} />)}</ul> : <Empty>No parcels waiting. They appear here once QC passes them.</Empty>}
      </Panel>
      <Panel title="With delivery partners">
        {road.length === 0 ? <Empty>Nothing on the road.</Empty> : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {road.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span><b>{o.id}</b> · {staffName(staff, o.fulfilment.deliveryPartnerId)}{o.fulfilment.failReason ? <span className="text-rose-700"> · {o.fulfilment.failReason}</span> : null}</span>
                <StageBadge stage={o.fulfilment.stage} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {delivered.length > 0 && (
        <Panel title="Recently delivered">
          <ul className="divide-y divide-neutral-100 text-sm">
            {delivered.map((o) => (
              <li key={o.id} className="flex justify-between gap-2 py-2"><span><b>{o.id}</b> · {staffName(staff, o.fulfilment.deliveryPartnerId)}</span><span className="text-xs text-neutral-500">{timeAgo(o.timeline[o.timeline.length - 1]?.at ?? o.placedAt)}</span></li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export default function CourierHandoverPage() {
  return <WarehouseManagerShell title="Courier Handover"><Handover /></WarehouseManagerShell>;
}
