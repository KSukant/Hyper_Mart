import { useMemo } from "react";
import { useLocation } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { EmptyNote, Panel, StatusPill, fmtTime } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner } from "@/components/warehouse/worker/workerUtils";

export default function QcFailedPage() {
  const gate = useGateStaff();
  const location = useLocation();
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const failedList = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return qcTasks
      .filter((t) => (t.assignedTo === empId || !t.assignedTo || selfClaim) && (t.status === "failed" || t.status === "hold"))
      .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));
  }, [gate, qcTasks, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · Failed" currentStep={4}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="qc-failed">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Failed</h1>
          <p className="text-xs text-gray-500 mt-0.5">Orders failed or held during QC inspection and their current re-pack status.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to QC queue" to="/warehouse/worker/quality-checker/queue" />}

        <Panel title={`Failed / Hold (${failedList.length})`} testId="qc-failed-list">
          {failedList.length === 0 ? (
            <EmptyNote>No failed or held QC inspections.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {failedList.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                return (
                  <article key={t.id} className="rounded-xl border border-rose-200 bg-rose-50/40 p-3.5 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-sm font-black text-[#17231E]">{t.orderId}</span>
                        <span className="ml-2 text-gray-500">Checked {fmtTime(t.completedAt ?? t.createdAt)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusPill status={t.status} />
                        {o && <StatusPill status={o.status} />}
                      </div>
                    </div>
                    <p className="font-semibold text-rose-800">Reason: {t.reason || "No reason recorded"}</p>
                  </article>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
