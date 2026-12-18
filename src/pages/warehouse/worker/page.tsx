import { Navigate } from "react-router";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ROLES } from "@/lib/staff";
import { WorkerDesk } from "@/components/hub/WorkerDesk";

export default function WorkerTaskPage() {
  const gate = useGateStaff();
  if (!gate) return null;
  const target = ROLES[gate.staff.role].home;
  if (target !== "/warehouse/worker") {
    return <Navigate to={target} replace />;
  }
  return (
    <>
      <title>My tasks | HyperMart Warehouse</title>
      <WorkerDesk />
    </>
  );
}
