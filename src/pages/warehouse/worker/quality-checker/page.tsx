import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { QcDesk } from "@/components/hub/WorkerDesk";

export default function QualityCheckerRoleHomePage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" workerName={gate.staff.name} pageNumber={50} currentStep={1} title="Quality Checker Home">
      <div className="mx-auto max-w-3xl space-y-4">
        <QcDesk me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
