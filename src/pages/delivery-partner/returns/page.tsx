import { useMemo, useState } from "react";
import { RotateCcw, Truck, CheckCircle2 } from "lucide-react";
import { useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { staffActor } from "@/lib/api/types";
import { collectReturnPickup, handoverReturnToWarehouse } from "@/lib/api/returns";
import { ActionMessage, EmptyNote, Panel, SmallButton, useHubAction } from "@/components/hub/ui";
import { formatINR } from "@/lib/format";
import type { StaffRole } from "@/lib/staff";

export default function ReturnsPage() {
  const gate = useGateStaff();
  const actor = gate
    ? staffActor(gate.staff)
    : { id: "DL-501", name: "Delivery Partner", role: "delivery_partner" as StaffRole };
  const returns = useHm((s) => s.returns);
  const myReturns = useMemo(() => returns.filter((r) => r.pickupPartnerId === actor.id), [returns, actor.id]);
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const { msg, runAsync } = useHubAction();

  return (
    <div className="space-y-6" data-testid="delivery-returns-page">
      <div>
        <h1 className="text-2xl font-black text-gray-900">Reverse Return Pickups</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          Collect approved customer returns and hand them over to warehouse Quality Check.
        </p>
      </div>

      <Panel title="Assigned Reverse Pickups" subtitle="Scoped to your delivery account.">
        <ActionMessage msg={msg} />
        {myReturns.length === 0 ? (
          <EmptyNote>No reverse pickups assigned right now.</EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100 text-xs">
            {myReturns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <strong className="font-mono text-sm">{r.id}</strong> · Order <strong className="font-mono">{r.orderId}</strong> · {formatINR(r.amount)}
                  <p className="text-gray-600">Reason: {r.reason} · Status: <strong className="uppercase">{r.status.replace(/_/g, " ")}</strong></p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {r.status === "pickup_assigned" && (
                    <>
                      <select
                        value={conditions[r.id] ?? "Good / Sealed"}
                        onChange={(e) => setConditions({ ...conditions, [r.id]: e.target.value })}
                        className="h-9 rounded-lg border border-gray-300 px-2 text-xs"
                      >
                        <option value="Good / Sealed">Good / Sealed</option>
                        <option value="Opened">Opened</option>
                        <option value="Damaged">Damaged</option>
                      </select>
                      <SmallButton onClick={() => runAsync(() => collectReturnPickup(actor, r.id, conditions[r.id] ?? "Good / Sealed"), `Return ${r.id} collected.`)}>
                        <RotateCcw className="h-3.5 w-3.5" /> Collect Item
                      </SmallButton>
                    </>
                  )}
                  {r.status === "collected" && (
                    <SmallButton onClick={() => runAsync(() => handoverReturnToWarehouse(actor, r.id), `Return ${r.id} handed over to warehouse.`)}>
                      <Truck className="h-3.5 w-3.5" /> Hand Over to Warehouse
                    </SmallButton>
                  )}
                  {(r.status === "handed_to_warehouse" || r.status.startsWith("inspected")) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-bold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" /> At Warehouse
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
