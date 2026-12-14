"use client";
/** The signed-in delivery partner's work, read live from the shared hub. */
import { useHub } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";

export function useDeliveryWork() {
  const me = useStaffUser("delivery")!;
  const orders = useHub((s) => s.orders);
  const returns = useHub((s) => s.returns);
  const cod = useHub((s) => s.cod);
  const mine = orders.filter((o) => o.fulfilment.deliveryPartnerId === me.id);
  return {
    me,
    active: mine.filter((o) => o.fulfilment.stage === "out_for_delivery"),
    failed: mine.filter((o) => o.fulfilment.stage === "delivery_failed"),
    delivered: mine.filter((o) => o.fulfilment.stage === "delivered"),
    pickups: returns.filter((r) => r.pickupPartnerId === me.id && r.status === "pickup_scheduled"),
    pickedUp: returns.filter((r) => r.pickupPartnerId === me.id && r.status !== "pickup_scheduled"),
    cod: cod.filter((c) => c.partnerId === me.id),
  };
}

export const FAIL_REASONS = ["Customer not available", "Address not found", "Customer asked to reschedule", "Customer refused the parcel", "Unsafe to deliver"];
