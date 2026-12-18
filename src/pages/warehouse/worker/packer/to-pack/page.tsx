import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { PackageCheck } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { startPacking } from "@/lib/api/fulfilment";
import { CompactTaskCard, MovedBanner } from "@/components/warehouse/worker/workerUtils";

export default function PackerToPackPage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const packingTasks = useHm((s) => s.packingTasks);
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const [movedNote, setMovedNote] = useState<string | null>((location.state as { movedNote?: string } | null)?.movedNote ?? null);

  const tasks = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return packingTasks.filter((t) => {
      if (!(t.assignedTo === empId || (!t.assignedTo && selfClaim))) return false;
      if (t.status !== "assigned" && t.status !== "unassigned") return false;
      const o = orders.find((x) => x.id === t.orderId);
      const q = [...qcTasks].reverse().find((x) => x.orderId === t.orderId);
      return !t.sendBackReason && o?.status !== "qc_failed" && q?.status !== "failed";
    });
  }, [gate, packingTasks, qcTasks, orders, selfClaim]);

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · To pack" currentStep={2}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="packer-to-pack">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">To pack</h1>
          <p className="text-xs text-gray-500 mt-0.5">Picked orders assigned to you and waiting to be packed.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to Packing now" to="/warehouse/worker/packer/active" />}
        <ActionMessage msg={msg} />

        <Panel title={`Picked orders (${tasks.length})`} subtitle="Click Start Packing to open the order in Packing now." testId="pack-queue">
          {tasks.length === 0 ? (
            <EmptyNote>No picked orders waiting for packing.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {tasks.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                if (!o) return null;
                return (
                  <CompactTaskCard
                    key={t.id}
                    order={o}
                    statusLabel={t.status}
                    testId="pack-card"
                    action={
                      <BigButton
                        onClick={() =>
                          runAsync(() => startPacking(actor, o.id), `Moved ${o.id} to Packing now.`).then((ok) => {
                            if (ok) {
                              setMovedNote(`Moved ${o.id} to Packing now`);
                              navigate(`/warehouse/worker/packer/active?orderId=${encodeURIComponent(o.id)}`, {
                                state: { movedNote: `Moved ${o.id} to Packing now` },
                              });
                            }
                          })
                        }
                      >
                        <PackageCheck className="h-4 w-4" aria-hidden /> Start Packing
                      </BigButton>
                    }
                  />
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
