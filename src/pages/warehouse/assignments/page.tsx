import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { ManagerPipelinePanel, WarehouseTeamPanel } from "@/components/hub/HubPanels";

export default function RoleAssignmentsPage() {
  return (
    <WarehouseManagerShell pageNumber={3} pageTitle="Order Staff Allocation">
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-black text-2xl sm:text-3xl text-[#17231E] tracking-tight">
            Order Staff Allocation
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
            Assign pickers, packers and QC inspectors to released orders and monitor live floor workloads.
          </p>
        </div>
        <ManagerPipelinePanel />
        <WarehouseTeamPanel />
      </div>
    </WarehouseManagerShell>
  );
}
