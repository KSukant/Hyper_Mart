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
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · Quality Check">
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Quality Check</h1>
          <p className="text-xs text-gray-500 mt-0.5">Inspect packed orders, pass or fail quality checks, and inspect returned items.</p>
        </div>
        <QcDesk me={gate.staff} focusTaskId={focusTaskId} />
      </div>
    </WarehouseWorkerShell>
  );
}
