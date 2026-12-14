"use client";
import { useHub } from "@/store/hub";
import type { Tone } from "@/components/ui/primitives";

export const STATUS: Record<string, [string, Tone]> = {
  placed: ["Placed", "grey"], confirmed: ["Confirmed", "green"], picking: ["Being picked", "green"], packed: ["Packed", "green"],
  out_for_delivery: ["Out for delivery", "lime"], delivered: ["Delivered", "dark"], cancelled: ["Cancelled", "redSoft"], partially_delivered: ["Partly delivered", "lime"],
};

/** Every order, from the shared hub (the same list the staff portals work on), newest first. */
export function useAllOrders() {
  const orders = useHub((s) => s.orders);
  return [...orders].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
}
