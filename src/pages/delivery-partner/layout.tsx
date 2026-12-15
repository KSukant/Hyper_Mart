import { Outlet } from "react-router";
import { DeliveryPartnerShell } from "@/components/delivery-partner/DeliveryPartnerShell";
import { StaffGate } from "@/components/hub/StaffGate";

export default function DeliveryPartnerLayout() {
  return (
    <StaffGate>
      <title>HyperMart Delivery Partner Portal</title>
      <meta
        name="description"
        content="HyperMart Delivery Partner — Route execution, deliveries, COD and returns."
      />
      <DeliveryPartnerShell>
        <Outlet />
      </DeliveryPartnerShell>
    </StaffGate>
  );
}
