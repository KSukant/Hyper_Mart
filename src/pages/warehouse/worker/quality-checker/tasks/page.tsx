import { useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { QcDesk } from "@/components/hub/WorkerDesk";

export default function QualityCheckerTasksPage() {
  const gate = useGateStaff();
  const [params] = useSearchParams();
  const focusTaskId = params.get("taskId") ?? params.get("orderId") ?? undefined;
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · Queue">
      <div className="mx-auto max-w-3xl space-y-4">
        <QcDesk me={gate.staff} focusTaskId={focusTaskId} />
      </div>
    </WarehouseWorkerShell>
  );
}
