import { useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PickerDesk } from "@/components/hub/WorkerDesk";

export default function PickerTasksQueuePage() {
  const gate = useGateStaff();
  const [params] = useSearchParams();
  const focusTaskId = params.get("taskId") ?? params.get("orderId") ?? undefined;
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · Pick Tasks">
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Pick Tasks</h1>
          <p className="text-xs text-gray-500 mt-0.5">Scan items, record variable weights, report shortages and complete picks.</p>
        </div>
        <PickerDesk me={gate.staff} focusTaskId={focusTaskId} />
      </div>
    </WarehouseWorkerShell>
  );
}
