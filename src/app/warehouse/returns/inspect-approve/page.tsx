"use client";
/** Returned items that reached the warehouse. Passing one restocks it and sends the refund to Finance. */
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { ReturnInspection } from "@/components/hub/ReturnInspection";
import { Empty, PageHead, Panel, ReturnBadge, Stat } from "@/components/hub/ui";
import { useHub, productName, staffName } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";

function Returns() {
  const me = useStaffUser("warehouse")!;
  const returns = useHub((s) => s.returns);
  const staff = useHub((s) => s.staff);
  const coming = returns.filter((r) => ["approved", "pickup_scheduled"].includes(r.status));
  return (
    <div className="space-y-6">
      <PageHead title="Inspect returns" subtitle="Support approves a return, a delivery partner brings it back, then the warehouse inspects it." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Waiting for inspection" value={returns.filter((r) => r.status === "picked_up").length} tone="amber" />
        <Stat label="On the way back" value={coming.length} />
        <Stat label="Passed" value={returns.filter((r) => ["inspected_pass", "refunded"].includes(r.status)).length} tone="green" />
        <Stat label="Failed" value={returns.filter((r) => r.status === "inspected_fail").length} tone="red" />
      </div>
      <Panel title="In the warehouse" subtitle="Quality checkers see this list in their workspace too">
        <ReturnInspection actor={me} warehouseId={me.warehouseId} />
      </Panel>
      <Panel title="On the way back">
        {coming.length === 0 ? <Empty>No returns on the way.</Empty> : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {coming.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span><b>{r.id}</b> · {productName(r.productId)} · pickup by {staffName(staff, r.pickupPartnerId)}</span>
                <ReturnBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export default function InspectReturnsPage() {
  return <WarehouseManagerShell title="Inspect Returns"><Returns /></WarehouseManagerShell>;
}
