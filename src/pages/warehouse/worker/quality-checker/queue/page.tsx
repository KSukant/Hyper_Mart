import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { ShieldCheck } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { BigButton, EmptyNote, Panel } from "@/components/hub/ui";
import { ReturnInspectionPanel } from "@/components/hub/WorkerDesk";
import { useHm } from "@/store/hm";
import { CompactTaskCard, MovedBanner, setActiveQcOrderId } from "@/components/warehouse/worker/workerUtils";

export default function QcQueuePage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const location = useLocation();
  const qcTasks = useHm((s) => s.qcTasks);
  const packages = useHm((s) => s.packages);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const waiting = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return qcTasks.filter(
      (t) => (t.assignedTo === empId || !t.assignedTo || selfClaim) && (t.status === "pending" || t.status === "assigned")
    );
  }, [gate, qcTasks, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · QC queue" currentStep={2}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="qc-queue-page">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">QC queue</h1>
          <p className="text-xs text-gray-500 mt-0.5">Packed orders waiting for final quality inspection.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to Checking now" to="/warehouse/worker/quality-checker/active" />}

        <Panel title={`Waiting for QC (${waiting.length})`} subtitle="Click Start check to inspect packages in Checking now." testId="qc-queue">
          {waiting.length === 0 ? (
            <EmptyNote>No packed orders waiting for QC inspection.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {waiting.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                if (!o) return null;
                const pkgCount = packages.filter((p) => p.orderId === o.id).length;
                return (
                  <CompactTaskCard
                    key={t.id}
                    order={o}
                    statusLabel={t.status}
                    testId="qc-card"
                    meta={<span>{pkgCount || 1} package(s) · {t.linkedPriorQcId ? `Re-inspection (${t.linkedPriorQcId})` : "First inspection"}</span>}
                    action={
                      <BigButton
                        onClick={() => {
                          setActiveQcOrderId(o.id);
                          navigate(`/warehouse/worker/quality-checker/active?orderId=${encodeURIComponent(o.id)}`, {
                            state: { movedNote: `Moved ${o.id} to Checking now` },
                          });
                        }}
                      >
                        <ShieldCheck className="h-4 w-4" aria-hidden /> Start check
                      </BigButton>
                    }
                  />
                );
              })}
            </div>
          )}
        </Panel>

        <ReturnInspectionPanel me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
