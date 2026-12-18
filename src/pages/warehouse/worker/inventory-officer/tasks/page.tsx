import { Navigate } from "react-router";

export default function InventoryOfficerTasksRedirect() {
  return <Navigate to="/warehouse/worker/inventory-officer/receiving" replace />;
}
