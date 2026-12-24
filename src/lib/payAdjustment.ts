import { loadRazorpayCheckoutScript } from "@/lib/api/checkout";
import type { AdjustmentPayment, VerifyPayload } from "@/lib/api/orderEdits";

type RzpCtor = new (opts: Record<string, unknown>) => { open: () => void };

export type PayOutcome =
  | { kind: "paid"; payload: VerifyPayload }
  | { kind: "dismissed" }
  | { kind: "error"; message: string };

/** Opens Razorpay for an order-edit / substitution top-up. Mock keys auto-confirm in dev sims. */
export async function openAdjustmentPayment(
  payment: AdjustmentPayment,
  description: string
): Promise<PayOutcome> {
  const isMock =
    payment.keyId?.startsWith("rzp_mock") || payment.razorpayOrderId.startsWith("order_mock");
  if (isMock) {
    if (import.meta.env.VITE_DEV_PAYMENT_SIM === "true") {
      return {
        kind: "paid",
        payload: {
          gatewayOrderId: payment.razorpayOrderId,
          gatewayPaymentId: `pay_mock_${Math.random().toString(36).slice(2, 12)}`,
          signature: "mock",
        },
      };
    }
    return { kind: "error", message: "Payments are in test mode right now. Please try again soon." };
  }
  const loaded = await loadRazorpayCheckoutScript();
  const Rzp = (window as unknown as { Razorpay?: RzpCtor }).Razorpay;
  if (!loaded || typeof Rzp !== "function") {
    return { kind: "error", message: "We couldn't open the payment window. Please try again." };
  }
  return new Promise<PayOutcome>((resolve) => {
    const rzp = new Rzp({
      key: payment.keyId,
      amount: payment.amountPaise,
      currency: payment.currency || "INR",
      name: "HyperMart",
      description,
      order_id: payment.razorpayOrderId,
      prefill: payment.prefill,
      handler: (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) =>
        resolve({
          kind: "paid",
          payload: {
            gatewayOrderId: resp.razorpay_order_id,
            gatewayPaymentId: resp.razorpay_payment_id,
            signature: resp.razorpay_signature,
          },
        }),
      modal: { ondismiss: () => resolve({ kind: "dismissed" }) },
    });
    rzp.open();
  });
}
