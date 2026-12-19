import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  KeyRound,
  Clock,
  FileText,
  Truck,
  ShoppingBag,
  Snowflake,
  Shirt,
  Sparkles,
  Cpu,
  ShieldAlert,
} from "lucide-react";
import { useOrders, type PlacedOrder } from "@/store";
import { useHm } from "@/store/hm";
import { fetchMyOrderDetailApi } from "@/lib/api/customerOrders";
import { isApiDataSource } from "@/lib/api/http";
import { formatINR } from "@/lib/format";
import { ProductArt } from "@/components/product/ProductArt";
import { allProducts } from "@/lib/catalog";

interface OrderConfirmationViewProps {
  orderCode: string;
}

export function OrderConfirmationView({ orderCode }: OrderConfirmationViewProps) {
  const storeOrder = useOrders((s) => s.orders.find((o) => o.id === orderCode));
  const hmOrder = useHm((s) => s.orders.find((o) => o.id === orderCode));
  const [liveOrder, setLiveOrder] = useState<PlacedOrder | null>(storeOrder ?? null);
  const [deliveryCode, setDeliveryCode] = useState<string | null>(hmOrder?.deliveryCode ?? null);

  useEffect(() => {
    if (storeOrder) setLiveOrder(storeOrder);
    if (hmOrder?.deliveryCode) setDeliveryCode(hmOrder.deliveryCode);
  }, [storeOrder, hmOrder]);

  useEffect(() => {
    if (!isApiDataSource() || !orderCode) return;
    let alive = true;
    void fetchMyOrderDetailApi(orderCode).then((res) => {
      if (!alive || !res.ok) return;
      setLiveOrder(res.data.legacy);
      if (res.data.hm.deliveryCode) setDeliveryCode(res.data.hm.deliveryCode);
    });
    return () => {
      alive = false;
    };
  }, [orderCode]);

  const order = liveOrder ?? storeOrder;
  const catalog = allProducts();

  const depts = new Set(
    (order?.lines ?? []).map((it) => {
      const prod = catalog.find((p) => p.id === it.productId);
      return prod?.department ?? "food";
    })
  );

  const tips: Array<{ icon: React.ReactNode; title: string; text: string }> = [];
  if (depts.has("food")) {
    tips.push({
      icon: <Snowflake className="h-4 w-4 text-emerald-700" />,
      title: "Fresh & Cold-Chain Care",
      text: "Refrigerate chilled dairy and fresh produce promptly after delivery.",
    });
  }
  if (depts.has("fashion")) {
    tips.push({
      icon: <Shirt className="h-4 w-4 text-[#6B2E5F]" />,
      title: "Easy Size & Colour Exchange",
      text: "Keep original tags intact for hassle-free 7-day size or colour exchanges.",
    });
  }
  if (depts.has("beauty")) {
    tips.push({
      icon: <Sparkles className="h-4 w-4 text-[#9C2F55]" />,
      title: "Sealed-Return Policy",
      text: "Beauty and personal care items are returnable only if the factory seal is unopened.",
    });
  }
  if (depts.has("electronics")) {
    tips.push({
      icon: <Cpu className="h-4 w-4 text-[#1D4E89]" />,
      title: "Digital Warranty & Installation",
      text: "Your serial number and digital warranty are linked automatically at dispatch.",
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-4">
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.3 }}
        className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-white p-6 sm:p-8 shadow-sm text-center"
      >
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-600 text-white shadow-md">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <p className="mt-3 text-xs font-extrabold uppercase tracking-widest text-emerald-700">
          Order Confirmed
        </p>
        <h1 className="mt-1 font-display text-2xl font-black text-ink sm:text-3xl">
          Thank you for shopping with HyperMart
        </h1>
        <p className="mt-2 text-sm text-muted">
          Order <strong className="font-mono text-ink" data-testid="confirmation-order-code">{orderCode}</strong>
          {order?.slot?.slotId ? (
            <>
              {" · "}Slot: <strong className="text-ink" data-testid="confirmation-slot">{order.slot.date} · {order.slot.slotId}</strong>
            </>
          ) : null}
        </p>

        <div className="mt-5 inline-flex flex-col items-center rounded-2xl border border-amber-200 bg-amber-50/90 px-5 py-3">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-900">
            <KeyRound className="h-3.5 w-3.5" />
            4-Digit Delivery Code
          </span>
          <span className="mt-1 font-mono text-2xl font-black tracking-[0.28em] text-ink" data-testid="confirmation-delivery-code">
            {deliveryCode ?? "Generated at dispatch"}
          </span>
          <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-800">
            <ShieldAlert className="h-3 w-3" />
            Share with the delivery partner only when receiving your order.
          </span>
        </div>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to={`/orders/${orderCode}`}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-primary-dark"
          >
            <Truck className="h-4 w-4" />
            Track order
          </Link>
          <Link
            to={`/orders/${orderCode}#invoice`}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-bold text-ink hover:bg-bg"
          >
            <FileText className="h-4 w-4 text-primary" />
            Invoice &amp; details
          </Link>
          <Link
            to="/shop"
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-bold text-ink hover:bg-bg"
          >
            <ShoppingBag className="h-4 w-4" />
            Continue shopping
          </Link>
        </div>
      </motion.div>

      {/* Live Status Timeline */}
      {order && (
        <div className="rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-ink flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              Live Order Timeline
            </h2>
            <span className="rounded-full bg-primary-tint px-3 py-1 text-[11px] font-extrabold uppercase text-primary">
              {order.status.replace(/_/g, " ")}
            </span>
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            {order.lines.map((it) => {
              const prod = catalog.find((p) => p.id === it.productId);
              const lineTotal = it.unitPrice * it.qty;
              return (
                <div key={`${it.productId}-${it.variantKey}`} className="flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {prod && <ProductArt product={prod} className="h-10 w-10 rounded-lg shrink-0" />}
                    <div className="min-w-0">
                      <p className="truncate font-bold text-ink">{prod?.name ?? it.productId}</p>
                      <p className="text-[11px] text-muted">
                        Qty {it.qty} · {formatINR(it.unitPrice)}
                      </p>
                    </div>
                  </div>
                  <span className="font-bold text-ink shrink-0">{formatINR(lineTotal)}</span>
                </div>
              );
            })}
          </div>

          <div className="border-t border-line pt-3 flex items-center justify-between text-sm font-black text-ink">
            <span>Total ({order.payment.method.toUpperCase()})</span>
            <span>{formatINR(order.charges.total)}</span>
          </div>
        </div>
      )}

      {/* Domain-specific care & return tips */}
      {tips.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {tips.map((t) => (
            <div key={t.title} className="rounded-2xl border border-line bg-white p-4 shadow-2xs flex items-start gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-bg">{t.icon}</span>
              <div>
                <p className="text-xs font-extrabold text-ink">{t.title}</p>
                <p className="mt-0.5 text-[11px] text-muted">{t.text}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
