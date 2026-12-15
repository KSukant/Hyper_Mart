import { Outlet } from "react-router";
import { AdminShell } from "@/components/admin/AdminShell";
import { StaffGate } from "@/components/hub/StaffGate";

export default function AdminLayout() {
  return (
    <StaffGate>
      <title>HyperMart Operations Hub</title>
      <meta
        name="description"
        content="Enterprise Operations Command, Inventory, Fulfillment and Governance Portal"
      />
      <AdminShell>
        <Outlet />
      </AdminShell>
    </StaffGate>
  );
}
