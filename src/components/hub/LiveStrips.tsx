"use client";
/** Small "live" panels that put the shared hub's real numbers on top of each portal's dashboard. */
import Link from "next/link";
import type { ReactNode } from "react";
import { useHub } from "@/store/hub";
import { useStaffUser } from "@/store/staffSession";
import { allProducts, getStock, variantStock } from "@/lib/catalog";
import { formatINR } from "@/lib/format";

function Strip({ title, items, testId }: { title: string; items: { label: string; value: ReactNode; href?: string; alert?: boolean }[]; testId: string }) {
  return (
    <div className="rounded-2xl bg-[#033129] p-4 text-white shadow-sm" data-testid={testId}>
      <p className="mb-3 text-xs font-bold uppercase tracking-wider text-[#C6F04A]">{title}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {items.map((i) => {
          const body = (
            <>
              <p className={`text-2xl font-extrabold ${i.alert ? "text-[#FDE68A]" : ""}`}>{i.value}</p>
              <p className="text-[11px] text-white/70">{i.label}</p>
            </>
          );
          return i.href
            ? <Link key={i.label} href={i.href} className="rounded-xl bg-white/10 px-3 py-2 transition hover:bg-white/20">{body}</Link>
            : <div key={i.label} className="rounded-xl bg-white/10 px-3 py-2">{body}</div>;
        })}
      </div>
    </div>
  );
}

const sum = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

export function SupportLiveStrip() {
  const returns = useHub((s) => s.returns);
  const orders = useHub((s) => s.orders);
  const toDecide = returns.filter((r) => r.status === "requested").length;
  const toBook = returns.filter((r) => r.status === "approved").length;
  return (
    <Strip testId="live-support" title="Live from customers" items={[
      { label: "Returns to decide", value: toDecide, href: "/portal/returns-refunds", alert: toDecide > 0 },
      { label: "Pickups to book", value: toBook, href: "/portal/returns-refunds", alert: toBook > 0 },
      { label: "Failed deliveries", value: orders.filter((o) => o.fulfilment.stage === "delivery_failed").length, alert: orders.some((o) => o.fulfilment.stage === "delivery_failed") },
      { label: "Orders out for delivery", value: orders.filter((o) => o.fulfilment.stage === "out_for_delivery").length },
      { label: "Refunds paid out", value: returns.filter((r) => r.status === "refunded").length },
    ]} />
  );
}

export function FinanceLiveStrip() {
  const refunds = useHub((s) => s.refunds);
  const cod = useHub((s) => s.cod);
  const orders = useHub((s) => s.orders);
  const pending = refunds.filter((r) => r.status === "pending");
  const deposited = cod.filter((c) => c.status === "deposited");
  return (
    <Strip testId="live-finance" title="Live money movements" items={[
      { label: "Refunds to release", value: `${pending.length} · ${formatINR(sum(pending))}`, href: "/portal/refund-processing", alert: pending.length > 0 },
      { label: "COD to settle", value: formatINR(sum(deposited)), href: "/portal/cod-settlement", alert: deposited.length > 0 },
      { label: "COD still with partners", value: formatINR(sum(cod.filter((c) => c.status === "with_partner"))) },
      { label: "Prepaid order value", value: formatINR(orders.filter((o) => o.payment.method !== "cod" && o.status !== "cancelled").reduce((a, o) => a + o.charges.total, 0)) },
      { label: "Refunded so far", value: formatINR(sum(refunds.filter((r) => r.status === "released"))) },
    ]} />
  );
}

export function AdminLiveStrip() {
  const orders = useHub((s) => s.orders);
  const staff = useHub((s) => s.staff);
  const audit = useHub((s) => s.audit);
  const refunds = useHub((s) => s.refunds);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Strip testId="live-admin" title="Live platform" items={[
      { label: "Orders placed today", value: orders.filter((o) => o.placedAt.slice(0, 10) === today).length },
      { label: "Orders in progress", value: orders.filter((o) => !["delivered", "cancelled"].includes(o.fulfilment.stage)).length },
      { label: "Active staff accounts", value: `${staff.filter((s) => s.active).length}/${staff.length}`, href: "/admin/users" },
      { label: "Refunds waiting for Finance", value: refunds.filter((r) => r.status === "pending").length },
      { label: "Actions logged", value: audit.length, href: "/admin/audit" },
    ]} />
  );
}

export function WarehouseStockStrip() {
  useHub((s) => s.stockDeltas); // re-render when stock changes
  const moves = useHub((s) => s.stockMoves);
  const me = useStaffUser("warehouse");
  const wh = me?.warehouseId ?? "wh-cbe-01";
  let skus = 0, low = 0, out = 0, units = 0;
  for (const p of allProducts()) for (const v of variantStock(p.id, wh)) {
    const s = getStock(p.id, wh, v.variantKey);
    skus++; units += s.available;
    if (s.status === "out") out++; else if (s.status === "low") low++;
  }
  return (
    <Strip testId="live-stock" title="Live stock at your warehouse" items={[
      { label: "Stock lines", value: skus },
      { label: "Units on hand", value: units.toLocaleString("en-IN") },
      { label: "Low stock", value: low, alert: low > 0, href: "/warehouse/inventory/adjustments" },
      { label: "Out of stock", value: out, alert: out > 0, href: "/warehouse/inventory/adjustments" },
      { label: "Stock changes logged", value: moves.filter((m) => m.warehouseId === wh).length },
    ]} />
  );
}
