import { placeOrder } from "./orders";
import { apiRequest, isApiDataSource, newIdempotencyKey } from "./http";
import { createAddressApi } from "./customer";
import {
  mapBackendOrderToLegacy,
  paiseToRupees,
  rupeesToPaise,
  type BackendOrderPayload,
} from "./mappers";
import { useAuth, useOrders, type PlacedOrder } from "@/store";
import { fetchMyOrderDetailApi } from "./customerOrders";
import type { CartItem, SavedAddress } from "@/types";
import type { ApiResult } from "./types";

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
  expectedPayable?: number;
}

export interface OnlinePaymentSession {
  orderCode: string;
  gatewayOrderId: string;
  keyId?: string;
  amountPaise: number;
  paymentMode: "mock" | "razorpay";
  prefill?: { name?: string; contact?: string; email?: string };
}

export type CheckoutResult =
  | {
      ok: true;
      order: PlacedOrder;
      paymentStatus: "paid" | "cod_due" | "pending";
      paymentReference?: string;
      paymentSession?: OnlinePaymentSession;
    }
  | {
      ok: false;
      error: string;
      errorCode?: string;
      newPayableRupees?: number;
      paymentStatus?: "failed";
    };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function submitCheckout(body: CheckoutPayload): Promise<CheckoutResult> {
  if (!body.address) {
    return {
      ok: false,
      errorCode: "ADDRESS_REQUIRED",
      error: "Please select or add a delivery address.",
    };
  }
  if (isApiDataSource() && !useAuth.getState().customerId) {
    return {
      ok: false,
      errorCode: "UNAUTHENTICATED",
      error: "Please sign in to place an order.",
    };
  }
  if (!isApiDataSource()) {
    const customerId = useAuth.getState().customerId ?? undefined;
    const res = await placeOrder({ ...body, customerId });
    if (!res.ok) {
      return {
        ok: false,
        errorCode: res.error.code,
        error: res.error.message,
        paymentStatus:
          res.error.code === "VALIDATION_ERROR" && body.paymentMethod === "upi"
            ? "failed"
            : undefined,
      };
    }
    return {
      ok: true,
      order: res.data.placedOrder,
      paymentStatus: res.data.paymentStatus,
      paymentReference: res.data.paymentReference,
    };
  }

  let addressId = body.address.id;
  if (!UUID_RE.test(addressId)) {
    const created = await createAddressApi({
      label: body.address.label ?? "Home",
      recipientName: body.address.name,
      phone: body.address.phone.replace(/\D/g, "").slice(-10),
      line1: body.address.line1,
      line2: body.address.line2,
      area: body.address.area || "Coimbatore",
      city: body.address.city || "Coimbatore",
      pincode: body.address.pincode,
      isDefault: true,
    });
    if (!created.ok) {
      return { ok: false, errorCode: created.error.code, error: created.error.message };
    }
    addressId = created.data.id;
  }

  const slotDate =
    body.slot?.date ??
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const slotCode =
    body.slot?.slotId && /^(s-\d+|SLOT-\d+)$/i.test(body.slot.slotId)
      ? body.slot.slotId
      : "s-15";

  const res = await apiRequest<
    BackendOrderPayload & {
      payment?: {
        gatewayOrderId: string;
        keyId?: string;
        amountPaise: number;
        mode?: string;
        prefill?: { name?: string; contact?: string; email?: string };
      };
    }
  >(
    "POST",
    "/checkout",
    {
      addressId,
      slotDate,
      slotCode,
      paymentMethod: body.paymentMethod,
      substitutionPref: "cancel_item",
      ...(body.expectedPayable != null
        ? { expectedTotalPaise: rupeesToPaise(body.expectedPayable) }
        : {}),
      ...(body.gift
        ? {
            giftWrap: true,
            ...(body.gift.message ? { giftMessage: body.gift.message } : {}),
          }
        : {}),
      ...(body.installationSlot ? { installationSlot: body.installationSlot } : {}),
    },
    { "Idempotency-Key": newIdempotencyKey() }
  );

  if (!res.ok) {
    const details = res.error.details as Record<string, unknown> | undefined;
    const newPaise =
      typeof details?.currentTotalPaise === "number"
        ? details.currentTotalPaise
        : typeof details?.newPayablePaise === "number"
          ? details.newPayablePaise
          : typeof details?.payablePaise === "number"
            ? details.payablePaise
            : undefined;
    return {
      ok: false,
      errorCode: res.error.code,
      error: res.error.message,
      newPayableRupees: newPaise != null ? paiseToRupees(newPaise) : undefined,
    };
  }

  const cid = useAuth.getState().customerId ?? "";
  let order = mapBackendOrderToLegacy(res.data, cid);
  const detail = await fetchMyOrderDetailApi(res.data.orderCode, cid);
  if (detail.ok) {
    order = detail.data.legacy;
  }
  useOrders.setState((s) => ({
    orders: [order, ...s.orders.filter((o) => o.id !== order.id)],
  }));
  if (body.paymentMethod === "cod") {
    return {
      ok: true,
      order,
      paymentStatus: "cod_due",
    };
  }

  const pay = res.data.payment;
  return {
    ok: true,
    order,
    paymentStatus: "pending",
    paymentSession: pay
      ? {
          orderCode: res.data.orderCode,
          gatewayOrderId: pay.gatewayOrderId,
          keyId: pay.keyId,
          amountPaise: pay.amountPaise,
          paymentMode: pay.mode === "razorpay" ? "razorpay" : "mock",
          prefill: pay.prefill,
        }
      : undefined,
  };
}

export async function simulateMockPaymentApi(
  orderCode: string,
  outcome: "success" | "failure"
): Promise<ApiResult<{ orderCode: string; orderStatus: string; paymentStatus: string; outcome: string }>> {
  return apiRequest("POST", `/dev/mock-payment/${encodeURIComponent(orderCode)}`, { outcome });
}

export async function retryOnlinePaymentApi(
  orderCode: string
): Promise<ApiResult<{ gatewayOrderId: string; amountPaise: number; keyId?: string; mode?: string }>> {
  return apiRequest("POST", `/payments/${encodeURIComponent(orderCode)}/retry`, {});
}

export async function verifyRazorpayPaymentApi(input: {
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature: string;
}): Promise<ApiResult<{ orderCode: string; orderStatus: string; paymentStatus: string }>> {
  return apiRequest("POST", "/payments/verify", input);
}

export async function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) return true;
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}
