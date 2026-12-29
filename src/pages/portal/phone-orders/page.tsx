import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  Clock,
  PhoneCall,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  cancelPhoneOrderApi,
  listMyPhoneOrdersApi,
  resendPhonePaymentLinkApi,
  switchPhoneOrderToCodApi,
  type MyPhoneOrderItem,
} from "@/lib/api/phoneOrders";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

const STATUS_TABS = [
  { id: "", label: "All" },
  { id: "awaiting_payment", label: "Awaiting payment" },
  { id: "confirmed", label: "Confirmed" },
  { id: "cancelled", label: "Cancelled" },
];

export default function MyPhoneOrdersPage() {
  const [statusFilter, setStatusFilter] = useState("");
  const [orders, setOrders] = useState<MyPhoneOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await listMyPhoneOrdersApi(statusFilter || undefined);
    setLoading(false);
    if (!res.ok) {
      setError(res.error.message || "Could not load phone orders.");
      return;
    }
    setOrders(res.data.items);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResendLink = async (orderCode: string) => {
    setBusyCode(orderCode);
    const res = await resendPhonePaymentLinkApi(orderCode);
    setBusyCode(null);
    if (!res.ok) {
      toast(res.error.message || "Could not resend payment link", "error");
      return;
    }
    toast(`Payment link resent for ${orderCode}`, "success");
    void load();
  };

  const handleSwitchCod = async (orderCode: string) => {
    setBusyCode(orderCode);
    const res = await switchPhoneOrderToCodApi(orderCode);
    setBusyCode(null);
    if (!res.ok) {
      toast(res.error.message || "Could not switch to COD", "error");
      return;
    }
    toast(`${orderCode} switched to Cash on Delivery`, "success");
    void load();
  };

  const handleCancel = async (orderCode: string) => {
    if (!cancelReason.trim()) {
      toast("Enter a cancellation reason", "error");
      return;
    }
    setBusyCode(orderCode);
    const res = await cancelPhoneOrderApi(orderCode, cancelReason.trim());
    setBusyCode(null);
    if (!res.ok) {
      toast(res.error.message || "Could not cancel order", "error");
      return;
    }
    toast(`Order ${orderCode} cancelled`, "success");
    setCancelTarget(null);
    setCancelReason("");
    void load();
  };

  return (
    <div className="min-h-screen bg-[#FAF8F2] p-4 md:p-6 space-y-6">
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#EAF7EF] text-[#073922] grid place-items-center">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#073922]">My Phone Orders</h1>
            <p className="text-xs text-[#6B7280]">Orders you placed on call · 5-minute edit/cancel window</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] bg-white text-sm font-semibold hover:bg-[#F3F4F6] cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <Link
            to="/portal/phone-orders/new"
            className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl bg-[#073922] text-white text-sm font-bold hover:bg-[#0B5132]"
          >
            <Plus className="w-4 h-4" />
            New phone order
          </Link>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="max-w-6xl mx-auto flex flex-wrap gap-2">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={cn(
              "min-h-[44px] px-4 rounded-xl text-xs font-bold transition cursor-pointer",
              statusFilter === tab.id
                ? "bg-[#073922] text-white"
                : "bg-white border border-[#E5E7EB] text-[#374151] hover:bg-[#F3F4F6]"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="max-w-6xl mx-auto">
        {error && (
          <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm mb-4">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-24 rounded-2xl bg-white border border-[#E5E7EB] animate-pulse" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E5E7EB] p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[#4B5563]">No phone orders found for this filter.</p>
            <Link
              to="/portal/phone-orders/new"
              className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl bg-[#073922] text-white text-sm font-bold"
            >
              Take a phone order
            </Link>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-[#E5E7EB] overflow-x-auto shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FAF8F2] border-b border-[#E5E7EB] text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                <tr>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Items / Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {orders.map((o) => (
                  <tr key={o.orderCode} className="hover:bg-[#FAF8F2]/60">
                    <td className="px-4 py-3.5">
                      <div className="font-extrabold text-[#073922]">{o.orderCode}</div>
                      <div className="text-[11px] text-[#6B7280]">
                        {new Date(o.createdAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold">{o.customerFirstName || "Customer"}</div>
                      <div className="text-xs text-[#6B7280]">{o.phoneMasked}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-extrabold">{formatINR(o.totalPaise / 100)}</div>
                      <div className="text-xs text-[#6B7280]">{o.itemCount} items</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase bg-[#EAF7EF] text-[#073922]">
                        {o.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-xs font-bold uppercase">{o.paymentMethod}</div>
                      <div className="text-[11px] text-[#6B7280]">{o.paymentStatus}</div>
                      {o.paymentLink?.expiresAt && o.status === "awaiting_payment" && (
                        <div className="text-[11px] text-amber-700 flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3" />
                          Link exp {new Date(o.paymentLink.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {o.canResendLink && (
                          <button
                            type="button"
                            disabled={busyCode === o.orderCode}
                            onClick={() => handleResendLink(o.orderCode)}
                            className="min-h-[44px] inline-flex items-center gap-1 px-3 rounded-xl border border-[#D1D5DB] text-xs font-bold hover:bg-[#F3F4F6] cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Resend link
                          </button>
                        )}
                        {o.canSwitchToCod && (
                          <button
                            type="button"
                            disabled={busyCode === o.orderCode}
                            onClick={() => handleSwitchCod(o.orderCode)}
                            className="min-h-[44px] inline-flex items-center gap-1 px-3 rounded-xl border border-[#D1D5DB] text-xs font-bold hover:bg-[#F3F4F6] cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Switch to COD
                          </button>
                        )}
                        {o.canCancel && (
                          <button
                            type="button"
                            disabled={busyCode === o.orderCode}
                            onClick={() => setCancelTarget(o.orderCode)}
                            className="min-h-[44px] inline-flex items-center gap-1 px-3 rounded-xl border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-50 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cancel modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-extrabold text-[#073922]">Cancel {cancelTarget}</h2>
            <p className="text-xs text-[#6B7280]">
              Cancelling within the 5-minute window releases reserved stock immediately.
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Customer requested cancellation..."
              aria-label="Cancellation reason"
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason("");
                }}
                className="min-h-[44px] px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
              >
                Keep order
              </button>
              <button
                type="button"
                disabled={busyCode === cancelTarget}
                onClick={() => handleCancel(cancelTarget)}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 text-white text-sm font-bold cursor-pointer"
              >
                Confirm cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
