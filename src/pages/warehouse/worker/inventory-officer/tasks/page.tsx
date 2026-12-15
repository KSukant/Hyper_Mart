import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { InventoryDesk } from "@/components/hub/WorkerDesk";

export default function InventoryOfficerTasksPage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Desk">
      <div className="mx-auto max-w-3xl space-y-4">
        <InventoryDesk me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
