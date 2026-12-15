import { placeOrder } from "./orders";
import { useAuth, type PlacedOrder } from "@/store";
import type { CartItem, SavedAddress } from "@/types";

// This logic moves to FastAPI POST /api/checkout in the backend phase.

export interface CheckoutPayload {
  items: CartItem[];
  pincode: string;
  cityId: string;
  isMember: boolean;
  paymentMethod: "upi" | "card" | "netbanking" | "wallet" | "cod";
  upiId?: string;
  address: SavedAddress;
  slot?: { date: string; slotId: string };
  gift?: { recipientName: string; message: string; hidePrice: boolean };
  installationSlot?: string;
}

export type CheckoutResult =
  | {
      ok: true;
      order: PlacedOrder;
      paymentStatus: "paid" | "cod_due" | "pending";
      paymentReference?: string;
    }
  | {
      ok: false;
      error: string;
      paymentStatus?: "failed";
    };

export async function submitCheckout(body: CheckoutPayload): Promise<CheckoutResult> {
  const customerId = useAuth.getState().customerId ?? undefined;
  const res = await placeOrder({ ...body, customerId });
  if (!res.ok) {
    return {
      ok: false,
      error: res.error.message,
      paymentStatus: res.error.code === "VALIDATION_ERROR" && body.paymentMethod === "upi" ? "failed" : undefined,
    };
  }
  return {
    ok: true,
    order: res.data.placedOrder,
    paymentStatus: res.data.paymentStatus,
    paymentReference: res.data.paymentReference,
  };
}
