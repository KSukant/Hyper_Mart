import { useMemo } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PickCard } from "@/components/hub/WorkerDesk";
import { ActionMessage, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner } from "@/components/warehouse/worker/workerUtils";
import { cn } from "@/lib/cn";

export default function PickerActivePage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const focusOrderId = params.get("orderId") ?? params.get("taskId") ?? undefined;
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const foreignFocus = useMemo(() => {
    if (!gate || !focusOrderId) return false;
    const t = pickingTasks.find((x) => x.orderId === focusOrderId || x.id === focusOrderId);
    return Boolean(t && t.assignedTo && t.assignedTo !== gate.staff.employeeId && !selfClaim);
  }, [gate, focusOrderId, pickingTasks, selfClaim]);

  const activeTasks = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return pickingTasks.filter(
      (t) => (t.assignedTo === empId || (!t.assignedTo && selfClaim)) && t.status === "in_progress"
    );
  }, [gate, pickingTasks, selfClaim]);

  const selectedTask = useMemo(() => {
    if (activeTasks.length === 0) return null;
    if (focusOrderId) {
      const hit = activeTasks.find((t) => t.orderId === focusOrderId || t.id === focusOrderId);
      if (hit) return hit;
    }
    return activeTasks[0];
  }, [activeTasks, focusOrderId]);

  if (!gate) return null;
  const activeOrder = selectedTask ? orders.find((o) => o.id === selectedTask.orderId) : null;

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · Picking now" currentStep={3}>
      <div className="mx-auto max-w-3xl space-y-4" data-testid="picker-active">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Picking now</h1>
          <p className="text-xs text-gray-500 mt-0.5">Scan each item by bin, record actual weight (±10%), or report shortages.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Back to New tasks" to="/warehouse/worker/picker/new" />}
        <ActionMessage msg={msg} />

        {activeTasks.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-gray-500">In progress ({activeTasks.length}):</span>
            {activeTasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setParams({ orderId: t.orderId })}
                className={cn(
                  "rounded-lg border px-2.5 py-1 font-mono text-xs font-bold",
                  selectedTask?.id === t.id
                    ? "border-[#087A4A] bg-[#087A4A] text-white"
                    : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                )}
              >
                {t.orderId}
              </button>
            ))}
          </div>
        )}

        {foreignFocus ? (
          <Panel title="Access denied" testId="pick-list">
            <p className="text-sm font-bold text-rose-700" role="alert">Not assigned to you.</p>
          </Panel>
        ) : !selectedTask || !activeOrder ? (
          <Panel title="No active pick task" testId="pick-list">
            <EmptyNote>
              No pick task is currently in progress.{" "}
              <Link to="/warehouse/worker/picker/new" className="font-bold text-[#087A4A] underline">
                Pick one from New tasks →
              </Link>
            </EmptyNote>
          </Panel>
        ) : (
          <Panel title={`Active order · ${activeOrder.id}`} testId="pick-list">
            <PickCard
              key={selectedTask.id}
              o={activeOrder}
              taskStatus={selectedTask.status}
              completedBy={selectedTask.completedBy}
              me={gate.staff}
              runAsync={runAsync}
              onComplete={() => {
                navigate("/warehouse/worker/picker/completed", {
                  state: { movedNote: `Moved ${activeOrder.id} to Completed` },
                });
              }}
            />
          </Panel>
        )}
      </div>
    </WarehouseWorkerShell>
  );
}
