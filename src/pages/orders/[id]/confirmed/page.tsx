import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HelpCircle,
  MapPin,
  Share2,
  Sparkles,
  Truck,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, toast } from "@/components/ui/primitives";
import { formatDay, formatINR } from "@/lib/format";
import type { PlacedOrder } from "@/store";
import { useAllOrders } from "@/lib/orders";
import { fetchMyOrderDetailApi } from "@/lib/api/customerOrders";
import { connectCustomerSse } from "@/lib/api/notifications";
import { markConfirmedViewedApi } from "@/lib/api/checkoutV2";
import { getProductById, productsInCity } from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { ProductArt } from "@/components/product/ProductArt";

const TIMELINE_STEPS = [
  { key: "confirmed", label: "Confirmed" },
  { key: "picking", label: "Packing" },
  { key: "ready_for_dispatch", label: "Ready" },
  { key: "out_for_delivery", label: "Out for delivery" },
  { key: "delivered", label: "Delivered" },
] as const;

function stepIndexForStatus(status: string): number {
  if (status === "delivered") return 4;
  if (["assigned_to_partner", "handed_over", "out_for_delivery"].includes(status)) return 3;
  if (status === "ready_for_dispatch") return 2;
  if (["released", "picking", "picked", "packing", "qc_pending"].includes(status)) return 1;
  return 0;
}

export default function OrderConfirmedPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const sessionCode = searchParams.get("session");
  const orders = useAllOrders();
  const [detailedOrder, setDetailedOrder] = useState<PlacedOrder | null>(null);
  const order = detailedOrder ?? orders.find((o) => o.id === id);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void fetchMyOrderDetailApi(id).then((res) => {
      if (alive && res.ok) setDetailedOrder(res.data.legacy);
    });
    if (sessionCode) void markConfirmedViewedApi(sessionCode);
    const disconnect = connectCustomerSse((_eventName, raw) => {
      const ev = (raw ?? {}) as { orderCode?: string };
      if (ev.orderCode === id) {
        void fetchMyOrderDetailApi(id).then((res) => {
          if (alive && res.ok) setDetailedOrder(res.data.legacy);
        });
      }
    });
    return () => {
      alive = false;
      disconnect();
    };
  }, [id, sessionCode]);

  const activeIdx = stepIndexForStatus(order?.status ?? "confirmed");
  const suggestions = productsInCity("cbe")
    .filter((p) => !order?.lines.some((l) => l.productId === p.id))
    .slice(0, 4);

  const handleCopy = async () => {
    if (!id) return;
    await navigator.clipboard?.writeText(id);
    setCopied(true);
    toast("Order code copied");
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/orders/${id}`;
    if (navigator.share) {
      await navigator.share({ title: `HyperMart Order ${id}`, url: shareUrl }).catch(() => {});
    } else {
      await navigator.clipboard?.writeText(shareUrl);
      toast("Tracking link copied for family");
    }
  };

  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Orders", href: "/orders" }, { label: "Confirmed" }]}>
      <div className="mx-auto max-w-4xl space-y-6 pb-12">
        {/* Top celebration */}
        <section className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-6 text-center shadow-xs">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md transition-transform duration-300 motion-reduce:transition-none">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold text-ink">Order confirmed</h1>
          <div className="mt-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-4 text-sm font-bold text-ink hover:bg-emerald-50"
            >
              <span>{id}</span>
              {copied ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4 text-muted" />}
            </button>
          </div>
          {order?.slot && (
            <p className="mt-2 text-sm font-medium text-emerald-900">
              Arriving <strong>{formatDay(order.slot.date)}</strong> ·{" "}
              {order.slot.slotLabel ?? order.shipments?.[0]?.slotLabel ?? order.slot.slotId}
            </p>
          )}
        </section>

        {/* Live SSE timeline */}
        <section className="rounded-3xl border border-stone-200 bg-white p-5">
          <h2 className="text-sm font-bold text-ink">Live order progress</h2>
          <ol className="mt-4 grid grid-cols-5 gap-2 text-center text-xs">
            {TIMELINE_STEPS.map((st, idx) => {
              const done = idx <= activeIdx;
              return (
                <li key={st.key} className="space-y-1.5">
                  <div
                    className={`mx-auto flex h-8 w-8 items-center justify-center rounded-full font-bold ${
                      done ? "bg-emerald-600 text-white" : "bg-stone-100 text-muted"
                    }`}
                  >
                    {done ? <Check className="h-4 w-4" /> : idx + 1}
                  </div>
                  <span className={done ? "block font-semibold text-ink" : "block text-muted"}>
                    {st.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Summary card */}
        {order && (
          <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
              <div>
                <p className="text-sm font-bold text-ink">
                  {order.payment.method === "cod"
                    ? `Cash ${formatINR(order.charges.total)} on delivery`
                    : `Paid ${formatINR(order.charges.total)} · ${order.payment.method.toUpperCase()}`}
                </p>
                {order.charges.discount > 0 && (
                  <p className="text-xs font-semibold text-emerald-700">
                    <Sparkles className="mr-1 inline h-3.5 w-3.5" />
                    You saved {formatINR(order.charges.discount)} on this order
                  </p>
                )}
              </div>
              <Link
                to={`/orders/${order.id}`}
                className={`${btn("secondary", "sm")} min-h-[44px] text-xs`}
              >
                Manage order / Pay UPI
              </Link>
            </div>

            <div className="flex items-start gap-2 text-xs text-muted">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                {order.address.name} · {order.address.line1}, {order.address.area},{" "}
                {order.address.pincode}
              </span>
            </div>

            <div className="divide-y divide-stone-100">
              {order.lines.map((ln) => {
                const prod = getProductById(ln.productId);
                const weightLabel =
                  ln.soldByWeight && ln.estimatedWeightGrams
                    ? ln.estimatedWeightGrams >= 1000
                      ? `${Number((ln.estimatedWeightGrams / 1000).toFixed(2))} kg`
                      : `${ln.estimatedWeightGrams} g`
                    : null;
                return (
                  <div key={`${ln.productId}-${ln.variantKey}`} className="flex items-center justify-between py-2 text-sm">
                    <span className="font-medium text-ink">
                      {ln.name ?? prod?.name ?? ln.productId} {weightLabel ? `· ${weightLabel}` : `× ${ln.qty}`}
                    </span>
                    <span className="font-semibold text-ink">
                      {formatINR(ln.lineTotal ?? ln.unitPrice * ln.qty)}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Action row */}
        <section className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <a
            href={`/api/v1/orders/${id}/calendar.ics`}
            download={`${id}-delivery.ics`}
            className={`${btn("secondary", "sm", "justify-center text-xs")} min-h-[44px]`}
          >
            <Calendar className="h-4 w-4" /> Add to calendar
          </a>
          <button
            type="button"
            onClick={handleShare}
            className={`${btn("secondary", "sm", "justify-center text-xs")} min-h-[44px]`}
          >
            <Share2 className="h-4 w-4" /> Share tracking
          </button>
          <Link
            to={`/orders/${id}`}
            className={`${btn("secondary", "sm", "justify-center text-xs")} min-h-[44px]`}
          >
            <Truck className="h-4 w-4" /> Change / cancel
          </Link>
          <a
            href={`/api/v1/orders/${id}/invoice.pdf`}
            target="_blank"
            rel="noreferrer"
            className={`${btn("secondary", "sm", "justify-center text-xs")} min-h-[44px]`}
          >
            <Download className="h-4 w-4" /> Invoice PDF
          </a>
          <Link
            to={`/help/complaint?order=${id}`}
            className={`${btn("secondary", "sm", "justify-center text-xs")} min-h-[44px]`}
          >
            <HelpCircle className="h-4 w-4" /> Need help
          </Link>
        </section>

        {/* While you wait */}
        {suggestions.length > 0 && (
          <section className="rounded-3xl border border-stone-200 bg-white p-5">
            <h2 className="text-sm font-bold text-ink">While you wait</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {suggestions.map((p) => {
                const pr = getPrice(p, "cbe", false, Date.now());
                return (
                  <Link
                    key={p.id}
                    to={`/product/${p.slug}`}
                    className="rounded-2xl border border-stone-100 p-3 hover:border-stone-300"
                  >
                    <div className="h-24 overflow-hidden rounded-xl bg-stone-50">
                      <ProductArt product={p} className="h-full w-full" />
                    </div>
                    <p className="mt-2 truncate text-xs font-semibold text-ink">{p.name}</p>
                    <p className="text-xs font-bold text-emerald-800">{formatINR(pr.finalPrice)}</p>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        <p className="text-center text-xs text-muted">
          We&apos;ll ask for 10-second feedback after delivery so your experience keeps getting better.
        </p>
      </div>
    </TaskPage>
  );
}
