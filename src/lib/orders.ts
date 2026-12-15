import { demoCustomers, deliverySlots } from "@/mocks";
import { useOrders, type PlacedOrder } from "@/store";
import type { Tone } from "@/components/ui/primitives";

export const STATUS: Record<string, [string, Tone]> = {
  placed: ["Placed", "grey"],
  confirmed: ["Confirmed", "green"],
  picking: ["Being picked", "green"],
  packed: ["Packed", "green"],
  out_for_delivery: ["Out for delivery", "lime"],
  delivered: ["Delivered", "dark"],
  cancelled: ["Cancelled", "redSoft"],
  partially_delivered: ["Partly delivered", "lime"],
};

export function useAllOrders(): PlacedOrder[] {
  const placed = useOrders((s) => s.orders);
  return [...placed].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
}

export const isDemoOrder = (_id: string) => false;
export { demoCustomers, deliverySlots };
