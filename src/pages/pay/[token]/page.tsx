import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { AlertTriangle, CheckCircle2, Clock, CreditCard, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import { loadRazorpayCheckoutScript } from "@/lib/api/checkout";
import {
  getPublicPayLinkApi,
  startPublicPayLinkApi,
  verifyPublicPayLinkApi,
  type PublicPayLinkInfo,
} from "@/lib/api/phoneOrders";
import { formatINR } from "@/lib/format";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

export default function PublicPaymentLinkPage() {
  const { token = "" } = useParams<{ token: string }>();
  const [info, setInfo] = useState<PublicPayLinkInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    const res = await getPublicPayLinkApi(token);
    setLoading(false);
    if (!res.ok) {
      setError(res.error.message || "Payment link not found or invalid.");
      return;
    }
    setInfo(res.data);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePay = async () => {
    if (!token || !info) return;
    setPaying(true);
    setError(null);
    const startRes = await startPublicPayLinkApi(token);
    if (!startRes.ok) {
      setPaying(false);
      setError(startRes.error.message || "Could not initialize payment.");
      return;
    }

    const { gatewayOrderId, amountPaise, currency, keyId, mock } = startRes.data;

    if (mock || !keyId) {
      const verifyRes = await verifyPublicPayLinkApi(token, {
        gatewayOrderId,
        gatewayPaymentId: `pay_mock_${Date.now()}`,
        signature: "mock_signature",
      });
      setPaying(false);
      if (!verifyRes.ok) {
        setError(verifyRes.error.message || "Payment verification failed.");
        return;
      }
      await load();
      return;
    }

    const loaded = await loadRazorpayCheckoutScript();
    if (!loaded || !window.Razorpay) {
      setPaying(false);
      setError("Could not load Razorpay checkout. Please try again.");
      return;
    }

    const rzp = new window.Razorpay({
      key: keyId,
      amount: amountPaise,
      currency,
      name: "HyperMart",
      description: `Order ${info.orderCode}`,
      order_id: gatewayOrderId,
      handler: async (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        const verifyRes = await verifyPublicPayLinkApi(token, {
          gatewayOrderId: resp.razorpay_order_id,
          gatewayPaymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
        });
        setPaying(false);
        if (!verifyRes.ok) {
          setError(verifyRes.error.message || "Payment verification failed.");
          return;
        }
        await load();
      },
      modal: {
        ondismiss: () => setPaying(false),
      },
      theme: { color: "#073922" },
    });
    rzp.open();
  };

  return (
    <div className="min-h-screen bg-[#FAF8F2] text-[#111827] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-[#E5E7EB] rounded-3xl shadow-lg overflow-hidden">
        <div className="bg-[#073922] px-6 py-5 text-white flex items-center justify-between">
          <Logo light size="sm" href="/" />
          <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#C6F04A]/20 text-[#C6F04A]">
            Secure Pay Link
          </span>
        </div>

        <div className="p-6 space-y-5">
          {loading ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-6 bg-[#F3F4F6] rounded-lg w-1/2" />
              <div className="h-16 bg-[#F3F4F6] rounded-xl" />
              <div className="h-12 bg-[#F3F4F6] rounded-xl" />
            </div>
          ) : error ? (
            <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : info?.status === "paid" ? (
            <div className="text-center py-4 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-[#EAF7EF] text-[#0B5132] grid place-items-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h1 className="text-xl font-extrabold text-[#073922]">Payment received</h1>
              <p className="text-sm text-[#4B5563]">
                Thank you{info.customerFirstName ? `, ${info.customerFirstName}` : ""}. Your order{" "}
                <strong>{info.orderCode}</strong> ({formatINR(info.amountPaise / 100)}) is confirmed.
              </p>
            </div>
          ) : info && info.status !== "active" ? (
            <div className="text-center py-4 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-amber-100 text-amber-800 grid place-items-center">
                <Clock className="w-8 h-8" />
              </div>
              <h1 className="text-xl font-extrabold text-[#111827]">
                Payment link {info.status}
              </h1>
              <p className="text-sm text-[#4B5563]">
                This payment link for order <strong>{info.orderCode}</strong> is no longer active. Please call HyperMart to place a new order.
              </p>
            </div>
          ) : info ? (
            <>
              <div className="space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Order {info.orderCode} · {info.itemCount} items
                </div>
                <h1 className="text-2xl font-extrabold text-[#073922]">
                  {formatINR(info.amountPaise / 100)}
                </h1>
                <p className="text-xs text-[#4B5563]">
                  {info.purpose === "cod_advance"
                    ? "20% COD advance payment"
                    : "Full order payment"}{" "}
                  {info.customerFirstName ? `for ${info.customerFirstName}` : ""}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#FAF8F2] border border-[#E5E7EB] flex items-center gap-2.5 text-xs text-[#4B5563]">
                <Clock className="w-4 h-4 text-[#0B5132] shrink-0" />
                <span>
                  Link expires at{" "}
                  <strong>
                    {new Date(info.expiresAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </strong>
                </span>
              </div>

              <button
                type="button"
                disabled={paying}
                onClick={handlePay}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-50 cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                {paying ? "Opening payment..." : `Pay ${formatINR(info.amountPaise / 100)}`}
              </button>

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#6B7280]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0B5132]" />
                <span>Powered by Razorpay · 256-bit encrypted</span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
