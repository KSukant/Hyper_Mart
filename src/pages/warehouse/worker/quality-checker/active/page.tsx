import { useEffect, useMemo } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { QcCard } from "@/components/hub/WorkerDesk";
import { ActionMessage, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner, getActiveQcOrderId, setActiveQcOrderId } from "@/components/warehouse/worker/workerUtils";

export default function QcActivePage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const focusOrderId = params.get("orderId") ?? params.get("taskId") ?? undefined;
  const qcTasks = useHm((s) => s.qcTasks);
  const packages = useHm((s) => s.packages);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  useEffect(() => {
    if (focusOrderId) setActiveQcOrderId(focusOrderId);
  }, [focusOrderId]);

  const waiting = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return qcTasks.filter(
      (t) => (t.assignedTo === empId || !t.assignedTo || selfClaim) && (t.status === "pending" || t.status === "assigned")
    );
  }, [gate, qcTasks, selfClaim]);

  const selectedTask = useMemo(() => {
    if (waiting.length === 0) return null;
    const targetId = focusOrderId || getActiveQcOrderId();
    if (targetId) {
      return waiting.find((t) => t.orderId === targetId || t.id === targetId) ?? null;
    }
    return null;
  }, [waiting, focusOrderId]);

  if (!gate) return null;
  const activeOrder = selectedTask ? orders.find((o) => o.id === selectedTask.orderId) : null;
  const orderPkgs = activeOrder ? packages.filter((p) => p.orderId === activeOrder.id) : [];

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · Checking now" currentStep={3}>
      <div className="mx-auto max-w-3xl space-y-4" data-testid="qc-active">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Checking now</h1>
          <p className="text-xs text-gray-500 mt-0.5">Verify package seals, item counts, cold-chain/damage condition, then Pass or Fail.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Back to QC queue" to="/warehouse/worker/quality-checker/queue" />}
        <ActionMessage msg={msg} />

        {!selectedTask || !activeOrder ? (
          <Panel title="No order selected for check" testId="qc-queue">
            <EmptyNote>
              Select an order from{" "}
              <Link to="/warehouse/worker/quality-checker/queue" className="font-bold text-[#087A4A] underline">
                QC queue →
              </Link>{" "}
              to begin inspection.
            </EmptyNote>
          </Panel>
        ) : (
          <div className="space-y-4">
            <Panel title={`Package summary · ${activeOrder.id}`} subtitle="Check seal status, weight, and item counts per package.">
              {orderPkgs.length === 0 ? (
                <p className="text-xs text-gray-500">1 sealed package ready for inspection.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {orderPkgs.map((p) => (
                    <div key={p.id} className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs">
                      <p className="font-mono font-black text-[#17231E]">{p.id}</p>
                      <p className="text-gray-600">
                        {p.packagingType} · {p.weightKg} kg · {p.itemLineIds.length} item(s) · Label {p.labelPrinted ? "Printed" : "Pending"}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title={`Inspection checklist · ${activeOrder.id}`} testId="qc-queue">
              <QcCard
                key={selectedTask.id}
                o={activeOrder}
                qc={selectedTask}
                me={gate.staff}
                runAsync={runAsync}
                onPass={() => {
                  setActiveQcOrderId(null);
                  navigate("/warehouse/worker/quality-checker/passed", {
                    state: { movedNote: `Moved ${activeOrder.id} to Passed` },
                  });
                }}
                onFail={() => {
                  setActiveQcOrderId(null);
                  navigate("/warehouse/worker/quality-checker/failed", {
                    state: { movedNote: `Moved ${activeOrder.id} to Failed (and Packer Returned from QC)` },
                  });
                }}
                onHold={() => {
                  setActiveQcOrderId(null);
                  navigate("/warehouse/worker/quality-checker/failed", {
                    state: { movedNote: `Moved ${activeOrder.id} to Failed / Hold` },
                  });
                }}
              />
            </Panel>
          </div>
        )}
      </div>
    </WarehouseWorkerShell>
  );
}
