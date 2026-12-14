"use client";
/** The real order pipeline across all warehouses, from the shared hub. */
import Link from "next/link";
import { useHub, type FulfilmentStage } from "@/store/hub";

const STEPS: { label: string; stages: FulfilmentStage[] }[] = [
  { label: "To release", stages: ["awaiting_release"] },
  { label: "Picking", stages: ["awaiting_pick", "picking"] },
  { label: "Packing", stages: ["awaiting_pack", "packing"] },
  { label: "Quality check", stages: ["awaiting_qc"] },
  { label: "Ready to ship", stages: ["ready_to_ship"] },
  { label: "Out for delivery", stages: ["out_for_delivery", "delivery_failed"] },
  { label: "Delivered", stages: ["delivered"] },
];

export function LiveFlowStrip() {
  const orders = useHub((s) => s.orders);
  return (
    <Link href="/portal/orders" className="block rounded-2xl bg-[#033129] p-4 text-white shadow-sm" data-testid="live-flow">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-wider text-[#C6F04A]">Live order flow</p>
        <span className="text-xs text-white/60">Open orders →</span>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {STEPS.map((s) => (
          <div key={s.label} className="rounded-xl bg-white/10 px-3 py-2">
            <p className="text-2xl font-extrabold">{orders.filter((o) => s.stages.includes(o.fulfilment.stage)).length}</p>
            <p className="text-[11px] text-white/70">{s.label}</p>
          </div>
        ))}
      </div>
    </Link>
  );
}
