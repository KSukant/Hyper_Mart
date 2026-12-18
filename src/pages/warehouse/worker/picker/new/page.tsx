import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ScanLine } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { startPicking } from "@/lib/api/fulfilment";
import { CompactTaskCard, MovedBanner } from "@/components/warehouse/worker/workerUtils";

export default function PickerNewTasksPage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const [movedNote, setMovedNote] = useState<string | null>((location.state as { movedNote?: string } | null)?.movedNote ?? null);

  const tasks = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return pickingTasks.filter(
      (t) =>
        (t.assignedTo === empId || (!t.assignedTo && selfClaim)) &&
        (t.status === "assigned" || t.status === "unassigned")
    );
  }, [gate, pickingTasks, selfClaim]);

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · New tasks" currentStep={2}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="picker-new-tasks">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">New tasks</h1>
          <p className="text-xs text-gray-500 mt-0.5">Pick tasks assigned to you and ready to start.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to Picking now" to="/warehouse/worker/picker/active" />}
        <ActionMessage msg={msg} />

        <Panel title={`Assigned queue (${tasks.length})`} subtitle="Click Start picking to move a task into Picking now." testId="pick-list">
          {tasks.length === 0 ? (
            <EmptyNote>No new picking tasks assigned to you right now.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => {
                const o = orders.find((x) => x.id === task.orderId);
                if (!o) return null;
                return (
                  <CompactTaskCard
                    key={task.id}
                    order={o}
                    statusLabel={task.status}
                    testId="pick-card"
                    action={
                      <BigButton
                        onClick={() =>
                          runAsync(() => startPicking(actor, o.id), `Moved ${o.id} to Picking now.`).then((ok) => {
                            if (ok) {
                              setMovedNote(`Moved ${o.id} to Picking now`);
                              navigate(`/warehouse/worker/picker/active?orderId=${encodeURIComponent(o.id)}`, {
                                state: { movedNote: `Moved ${o.id} to Picking now` },
                              });
                            }
                          })
                        }
                      >
                        <ScanLine className="h-4 w-4" aria-hidden /> Start Picking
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
