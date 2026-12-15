import { Outlet } from "react-router";
import { StaffGate } from "@/components/hub/StaffGate";

export default function WarehouseLayout() {
  return (
    <StaffGate>
      <title>HyperMart Warehouse</title>
      <Outlet />
    </StaffGate>
  );
}
