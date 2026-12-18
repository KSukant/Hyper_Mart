import { useMemo } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PackCard } from "@/components/hub/WorkerDesk";
import { ActionMessage, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner } from "@/components/warehouse/worker/workerUtils";
import { cn } from "@/lib/cn";

export default function PackerActivePage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const focusOrderId = params.get("orderId") ?? params.get("taskId") ?? undefined;
  const packingTasks = useHm((s) => s.packingTasks);
  const packages = useHm((s) => s.packages);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const activeTasks = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return packingTasks.filter(
      (t) => (t.assignedTo === empId || (!t.assignedTo && selfClaim)) && t.status === "in_progress"
    );
  }, [gate, packingTasks, selfClaim]);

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
  const orderPkgs = activeOrder ? packages.filter((p) => p.orderId === activeOrder.id) : [];
  const expectedLines = activeOrder ? activeOrder.items.filter((l) => l.itemStatus !== "cancelled" && l.pickedQty > 0) : [];
  const step1Done = expectedLines.length > 0 && expectedLines.every((l) => l.scannedAtPackQty >= l.pickedQty);
  const step2Done = orderPkgs.length > 0 && expectedLines.every((l) => Boolean(l.packageId && orderPkgs.some((p) => p.id === l.packageId)));
  const step3Done = orderPkgs.length > 0 && orderPkgs.every((p) => p.checklist.every((c) => c.checked));
  const step4Done = orderPkgs.length > 0 && orderPkgs.every((p) => p.labelPrinted);

  const stepsProgress = [
    { num: 1, label: "Scan items", done: step1Done },
    { num: 2, label: "Packages", done: step2Done },
    { num: 3, label: "Checklist", done: step3Done },
    { num: 4, label: "Label", done: step4Done },
  ];

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · Packing now" currentStep={3}>
      <div className="mx-auto max-w-3xl space-y-4" data-testid="packer-active">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Packing now</h1>
          <p className="text-xs text-gray-500 mt-0.5">Scan items, create packages, tick checklists, print labels, and complete packing.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Back to To pack" to="/warehouse/worker/packer/to-pack" />}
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

        {!selectedTask || !activeOrder ? (
          <Panel title="No active packing task" testId="pack-queue">
            <EmptyNote>
              No order is currently being packed.{" "}
              <Link to="/warehouse/worker/packer/to-pack" className="font-bold text-[#087A4A] underline">
                Start one from To pack →
              </Link>
            </EmptyNote>
          </Panel>
        ) : (
          <>
            {selectedTask.sendBackReason && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-900">
                Returned from QC: {selectedTask.sendBackReason}
              </div>
            )}

            <div className="grid grid-cols-4 gap-2">
              {stepsProgress.map((sp) => (
                <div
                  key={sp.num}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-center text-xs font-bold",
                    sp.done ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-[#E1E8E3] bg-white text-gray-600"
                  )}
                >
                  {sp.num}. {sp.label} {sp.done ? "✓" : ""}
                </div>
              ))}
            </div>

            <Panel title={`Active order · ${activeOrder.id}`} testId="pack-queue">
              <PackCard
                key={selectedTask.id}
                o={activeOrder}
                taskStatus={selectedTask.status}
                completedBy={selectedTask.completedBy}
                me={gate.staff}
                runAsync={runAsync}
                onComplete={() => {
                  navigate("/warehouse/worker/packer/sent", {
                    state: { movedNote: `Moved ${activeOrder.id} to Sent to QC` },
                  });
                }}
              />
            </Panel>
          </>
        )}
      </div>
    </WarehouseWorkerShell>
  );
}
