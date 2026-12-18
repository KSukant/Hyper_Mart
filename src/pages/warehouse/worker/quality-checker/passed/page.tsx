import { useMemo } from "react";
import { useLocation } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner, ReadOnlyHistoryRow } from "@/components/warehouse/worker/workerUtils";

export default function QcPassedPage() {
  const gate = useGateStaff();
  const location = useLocation();
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const passed = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return qcTasks
      .filter((t) => (t.assignedTo === empId || !t.assignedTo || selfClaim) && t.status === "passed")
      .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));
  }, [gate, qcTasks, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · Passed" currentStep={5}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="qc-passed">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Passed</h1>
          <p className="text-xs text-gray-500 mt-0.5">Orders cleared by QC with invoice numbers (read-only).</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to QC queue" to="/warehouse/worker/quality-checker/queue" />}

        <Panel title={`Passed inspections (${passed.length})`} testId="qc-passed-list">
          {passed.length === 0 ? (
            <EmptyNote>No passed QC inspections yet.</EmptyNote>
          ) : (
            <div className="space-y-2">
              {passed.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                const invNo = t.invoiceNo;
                return (
                  <ReadOnlyHistoryRow
                    key={t.id}
                    id={t.orderId}
                    subtitle={`Invoice ${invNo ?? "Generated"} · Passed ${fmtTime(t.completedAt ?? t.createdAt)}`}
                    status="qc_passed"
                  >
                    <div className="space-y-1 text-xs text-gray-700">
                      <p><strong>Invoice number:</strong> <span className="font-mono">{invNo ?? "—"}</span></p>
                      <p><strong>Order status:</strong> {o?.status ?? "ready_for_dispatch"}</p>
                      <p><strong>Inspector:</strong> {t.completedBy ?? gate.staff.name}</p>
                    </div>
                  </ReadOnlyHistoryRow>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
