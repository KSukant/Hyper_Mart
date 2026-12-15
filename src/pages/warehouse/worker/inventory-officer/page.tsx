import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { InventoryDesk } from "@/components/hub/WorkerDesk";

export default function InventoryOfficerRoleHomePage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" workerName={gate.staff.name} title="Inventory Officer Home">
      <div className="mx-auto max-w-3xl space-y-4">
        <InventoryDesk me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
