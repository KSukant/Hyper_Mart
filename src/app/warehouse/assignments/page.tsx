"use client";
/** The warehouse team grouped by role, with what each person has on their plate right now.
 *  Roles themselves are set by the admin (Admin → Users); the manager assigns the work. */
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { Badge, PageHead, Panel } from "@/components/hub/ui";
import { useHub } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import { ROLES, type StaffRole } from "@/lib/staff";

const GROUPS: { role: StaffRole; slot?: "pickerId" | "packerId" | "qcId"; open: string[] }[] = [
  { role: "picker", slot: "pickerId", open: ["awaiting_pick", "picking"] },
  { role: "packer", slot: "packerId", open: ["awaiting_pack", "packing"] },
  { role: "quality_checker", slot: "qcId", open: ["awaiting_qc"] },
  { role: "inventory_officer", open: [] },
  { role: "delivery_partner", open: ["out_for_delivery", "delivery_failed"] },
];

function Team() {
  const me = useStaffUser("warehouse")!;
  const wh = me.warehouseId ?? "wh-cbe-01";
  const staff = useHub((s) => s.staff).filter((s) => s.warehouseId === wh);
  const orders = useHub((s) => s.orders).filter((o) => o.warehouseId === wh);
  const returns = useHub((s) => s.returns);
  const moves = useHub((s) => s.stockMoves);
  return (
    <div className="space-y-6">
      <PageHead title="Team & roles" subtitle="Who works here and their live workload. Assign tasks on the Fulfilment board; roles are managed by Admin." />
      <div className="grid gap-5 lg:grid-cols-2">
        {GROUPS.map((g) => {
          const people = staff.filter((s) => s.role === g.role);
          return (
            <Panel key={g.role} title={`${ROLES[g.role].label}s`} subtitle={ROLES[g.role].description}>
              <ul className="divide-y divide-neutral-100">
                {people.map((p) => {
                  const open = g.role === "delivery_partner"
                    ? orders.filter((o) => o.fulfilment.deliveryPartnerId === p.id && g.open.includes(o.fulfilment.stage)).length + returns.filter((r) => r.pickupPartnerId === p.id && r.status === "pickup_scheduled").length
                    : g.slot ? orders.filter((o) => o.fulfilment[g.slot!] === p.id && g.open.includes(o.fulfilment.stage)).length : moves.filter((m) => m.by === p.name).length;
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div>
                        <p className="text-sm font-bold">{p.name} <span className="font-normal text-neutral-400">· {p.employeeId}</span></p>
                        <p className="text-xs text-neutral-500">{g.role === "inventory_officer" ? `${open} stock changes logged` : `${open} open task${open === 1 ? "" : "s"}`}</p>
                      </div>
                      {p.active ? (open ? <Badge tone="blue">Busy</Badge> : <Badge tone="green">Free</Badge>) : <Badge tone="grey">Switched off</Badge>}
                    </li>
                  );
                })}
                {people.length === 0 && <li className="py-2 text-sm text-neutral-500">Nobody in this role.</li>}
              </ul>
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

export default function TeamPage() {
  return <WarehouseManagerShell title="Team & Roles"><Team /></WarehouseManagerShell>;
}
