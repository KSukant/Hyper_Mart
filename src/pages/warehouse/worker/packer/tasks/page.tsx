import { useSearchParams } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { PackerDesk } from "@/components/hub/WorkerDesk";

export default function PackerTasksQueuePage() {
  const gate = useGateStaff();
  const [params] = useSearchParams();
  const focusTaskId = params.get("taskId") ?? params.get("orderId") ?? undefined;
  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · Packing Tasks">
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Packing Tasks</h1>
          <p className="text-xs text-gray-500 mt-0.5">Create packages, print shipping labels, complete checklists and hand off to QC.</p>
        </div>
        <PackerDesk me={gate.staff} focusTaskId={focusTaskId} />
      </div>
    </WarehouseWorkerShell>
  );
}
