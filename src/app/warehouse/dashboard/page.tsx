"use client";
/** Warehouse manager home: today's flow through the floor, what needs a decision, and the team. */
import Link from "next/link";
import { ArrowRight, ClipboardList, PackageCheck, ShieldCheck, Truck, RotateCcw, Boxes } from "lucide-react";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { Badge, Empty, PageHead, Panel, StageBadge, Stat, timeAgo } from "@/components/hub/ui";
import { useHub, type FulfilmentStage } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import { getWarehouse } from "@/lib/catalog";
import { ROLES } from "@/lib/staff";

const FLOW: { label: string; stages: FulfilmentStage[]; icon: typeof ClipboardList; href: string }[] = [
  { label: "Picking", stages: ["awaiting_pick", "picking"], icon: ClipboardList, href: "/warehouse/fulfilment" },
  { label: "Packing", stages: ["awaiting_pack", "packing"], icon: PackageCheck, href: "/warehouse/fulfilment" },
  { label: "Quality check", stages: ["awaiting_qc"], icon: ShieldCheck, href: "/warehouse/quality" },
  { label: "Ready to ship", stages: ["ready_to_ship"], icon: Truck, href: "/warehouse/courier" },
];

function Dashboard() {
  const me = useStaffUser("warehouse")!;
  const wh = me.warehouseId ?? "wh-cbe-01";
  const staff = useHub((s) => s.staff);
  const audit = useHub((s) => s.audit);
  const returns = useHub((s) => s.returns);
  const orders = useHub((s) => s.orders).filter((o) => o.warehouseId === wh);
  const needs = [
    ...orders.filter((o) => o.fulfilment.stage === "awaiting_pick" && !o.fulfilment.pickerId).map((o) => ({ o, what: "needs a picker" })),
    ...orders.filter((o) => o.fulfilment.stage === "awaiting_pack" && !o.fulfilment.packerId).map((o) => ({ o, what: "needs a packer" })),
    ...orders.filter((o) => o.fulfilment.stage === "awaiting_qc" && !o.fulfilment.qcId).map((o) => ({ o, what: "needs a quality checker" })),
    ...orders.filter((o) => o.fulfilment.stage === "ready_to_ship").map((o) => ({ o, what: "ready for a delivery partner" })),
  ];
  const toInspect = returns.filter((r) => r.status === "picked_up").length;
  const activity = audit.filter((a) => a.portal === "warehouse" || a.portal === "delivery").slice(0, 8);

  return (
    <div className="space-y-6">
      <PageHead title={`Good day, ${me.name.split(" ")[0]}`} subtitle={`${getWarehouse(wh)?.name ?? wh} · live view of every order on the floor`}
        right={<Link href="/warehouse/fulfilment" className="inline-flex items-center gap-1.5 rounded-xl bg-[#033129] px-4 py-2.5 text-sm font-bold text-white">Open fulfilment board <ArrowRight className="h-4 w-4" /></Link>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {FLOW.map((f) => {
          const n = orders.filter((o) => f.stages.includes(o.fulfilment.stage)).length;
          const Icon = f.icon;
          return (
            <Link key={f.label} href={f.href} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 transition hover:ring-[#087A4A]">
              <div className="flex items-center justify-between"><p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">{f.label}</p><Icon className="h-4 w-4 text-[#087A4A]" /></div>
              <p className="mt-1 text-3xl font-extrabold text-neutral-900">{n}</p>
            </Link>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Waiting for Ops release" value={orders.filter((o) => o.fulfilment.stage === "awaiting_release").length} />
        <Stat label="Out for delivery" value={orders.filter((o) => o.fulfilment.stage === "out_for_delivery").length} />
        <Stat label="Failed deliveries" value={orders.filter((o) => o.fulfilment.stage === "delivery_failed").length} tone="red" />
        <Stat label="Returns to inspect" value={toInspect} tone={toInspect ? "amber" : "green"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Panel title="Needs your decision" subtitle="Unassigned work and parcels waiting to leave">
          {needs.length === 0 ? <Empty>All work is assigned. Nice.</Empty> : (
            <ul className="divide-y divide-neutral-100">
              {needs.slice(0, 10).map(({ o, what }) => (
                <li key={o.id + what} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <span><Link href={`/warehouse/orders/${o.id}`} className="font-bold text-[#087A4A]">{o.id}</Link> {what}</span>
                  <StageBadge stage={o.fulfilment.stage} />
                </li>
              ))}
            </ul>
          )}
          {toInspect > 0 && <Link href="/warehouse/returns/inspect-approve" className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800"><RotateCcw className="h-4 w-4" /> {toInspect} returned item{toInspect > 1 ? "s" : ""} to inspect</Link>}
        </Panel>
        <Panel title="Floor activity" right={<Link href="/warehouse/reports/audit-logs" className="text-xs font-bold text-[#087A4A]">Audit log →</Link>}>
          {activity.length === 0 ? <Empty>No activity yet today.</Empty> : (
            <ul className="space-y-2 text-sm">
              {activity.map((a) => (
                <li key={a.id} className="flex justify-between gap-2"><span><b>{a.actorName}</b> {a.action.toLowerCase()} <span className="text-neutral-500">{a.ref}</span></span><span className="shrink-0 text-xs text-neutral-400">{timeAgo(a.at)}</span></li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Team on shift" right={<Link href="/warehouse/assignments" className="text-xs font-bold text-[#087A4A]">Team & roles →</Link>}>
        <div className="flex flex-wrap gap-2">
          {staff.filter((s) => s.warehouseId === wh && s.id !== me.id).map((s) => {
            const busy = orders.some((o) => [o.fulfilment.pickerId, o.fulfilment.packerId, o.fulfilment.qcId, o.fulfilment.deliveryPartnerId].includes(s.id) && !["delivered", "cancelled", "ready_to_ship"].includes(o.fulfilment.stage));
            return <span key={s.id} className="inline-flex items-center gap-2 rounded-full bg-neutral-50 px-3 py-1.5 text-xs ring-1 ring-neutral-200"><b>{s.name}</b><span className="text-neutral-500">{ROLES[s.role].label}</span>{busy ? <Badge tone="blue">Busy</Badge> : <Badge tone="green">Free</Badge>}</span>;
          })}
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-neutral-500"><Boxes className="h-3.5 w-3.5" /> Floor staff sign in at the Warehouse login and land in their own workspace.</p>
      </Panel>
    </div>
  );
}

export default function WarehouseDashboardPage() {
  return <WarehouseManagerShell title="Dashboard"><Dashboard /></WarehouseManagerShell>;
}
