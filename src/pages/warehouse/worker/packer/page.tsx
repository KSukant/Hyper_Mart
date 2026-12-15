import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PackerDesk } from "@/components/hub/WorkerDesk";

export default function PackerRoleHomePage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PACKER" workerName={gate.staff.name} pageNumber={44} currentStep={1} title="Packer Home">
      <div className="mx-auto max-w-3xl space-y-4">
        <PackerDesk me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
