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
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · My Tasks">
      <div className="mx-auto max-w-3xl space-y-4">
        <PickerDesk me={gate.staff} focusTaskId={focusTaskId} />
      </div>
    </WarehouseWorkerShell>
  );
}
