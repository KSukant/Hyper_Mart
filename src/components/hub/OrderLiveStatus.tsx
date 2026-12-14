"use client";
/** What staff are doing with a customer's order right now: failed delivery attempts, returns and refunds. */
import { RETURN_LABEL, useHub, productName, type HubOrder } from "@/store/hub";

export function OrderLiveStatus({ o }: { o: HubOrder }) {
  const all = useHub((s) => s.returns);
  const returns = all.filter((r) => r.orderId === o.id);
  const failed = o.fulfilment.stage === "delivery_failed";
  if (!failed && !returns.length && !(o.refund && o.status !== "cancelled")) return null;
  return (
    <div className="mb-5 space-y-2" data-testid="order-live-status">
      {failed && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Delivery attempt failed:</b> {o.fulfilment.failReason}. The partner will try again.
        </div>
      )}
      {returns.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white px-4 py-3 text-sm">
          <span><b>Return {r.id}</b> · {productName(r.productId)}{r.inspectionNote && r.status === "inspected_fail" ? ` — ${r.inspectionNote}` : ""}</span>
          <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">{RETURN_LABEL[r.status]}</span>
        </div>
      ))}
      {o.refund && o.status !== "cancelled" && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <b>{o.refund.status}</b>: ₹{o.refund.amount.toLocaleString("en-IN")}{o.refund.status === "Refunded" ? "" : ` · expected by ${o.refund.expected}`}
        </div>
      )}
    </div>
  );
}
