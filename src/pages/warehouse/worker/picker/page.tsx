import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PickerDesk } from "@/components/hub/WorkerDesk";

export default function PickerRoleHomePage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PICKER" workerName={gate.staff.name} pageNumber={38} currentStep={1} title="Picker Home">
      <div className="mx-auto max-w-3xl space-y-4">
        <PickerDesk me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
