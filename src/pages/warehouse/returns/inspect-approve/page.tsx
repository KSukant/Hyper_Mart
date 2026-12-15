import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { inspectReturn } from "@/lib/api/returns";
import { ActionMessage, EmptyNote, Panel, SmallButton, fmtTime, useHubAction } from "@/components/hub/ui";
import { formatINR } from "@/lib/format";
import type { StaffRole } from "@/lib/staff";

export default function InspectAndApproveReturnsPage() {
  const gate = useGateStaff();
  const actor = gate
    ? staffActor(gate.staff)
    : { id: "WH-401", name: "Warehouse Manager", role: "warehouse_manager" as StaffRole };
  const returns = useHm((s) => s.returns);
  const waiting = returns.filter((r) => r.status === "handed_to_warehouse");
  const { msg, runAsync } = useHubAction();

  return (
    <WarehouseManagerShell pageNumber={15} pageTitle="Inspect & Approve Returns">
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-black text-2xl sm:text-3xl text-[#17231E] tracking-tight">
            Return Inspection Queue
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
            Inspect returns received at warehouse dock to restock or log damaged inventory and trigger customer refunds.
          </p>
        </div>

        <Panel title={`Pending Return Inspection (${waiting.length})`}>
          <ActionMessage msg={msg} />
          {waiting.length === 0 ? (
            <EmptyNote>No returned parcels waiting warehouse inspection right now.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {waiting.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <strong className="font-mono text-sm">{r.id}</strong> · Order <strong className="font-mono">{r.orderId}</strong> · {formatINR(r.amount)} · Handed over {fmtTime(r.handedToWarehouseAt ?? r.createdAt)}
                    <p className="text-gray-600">Condition at pickup: {r.pickupCondition ?? "—"} · Customer reason: {r.reason}</p>
                  </div>
                  <div className="flex gap-2">
                    <SmallButton onClick={() => runAsync(() => inspectReturn(actor, r.id, "restock"), `${r.id} accepted & restocked.`)}>
                      Accept &amp; Restock
                    </SmallButton>
                    <SmallButton tone="warn" onClick={() => runAsync(() => inspectReturn(actor, r.id, "refurbish"), `${r.id} marked refurbish.`)}>
                      Refurbish
                    </SmallButton>
                    <SmallButton tone="danger" onClick={() => runAsync(() => inspectReturn(actor, r.id, "damaged"), `${r.id} marked damaged.`)}>
                      Damaged
                    </SmallButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseManagerShell>
  );
}
