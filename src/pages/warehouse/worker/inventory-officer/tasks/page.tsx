import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { InventoryReceivingAndAdjustmentsPanel } from "@/components/hub/WorkerDesk";

export default function InventoryOfficerTasksPage() {
  const gate = useGateStaff();
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Goods Receiving & Adjustments">
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Goods Receiving &amp; Adjustments</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Receive incoming stock into Coimbatore DC or request stock adjustments for manager approval.
          </p>
        </div>
        <InventoryReceivingAndAdjustmentsPanel me={gate.staff} />
      </div>
    </WarehouseWorkerShell>
  );
}
