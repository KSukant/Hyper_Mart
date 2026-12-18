import { useState } from "react";
import { Link } from "react-router";
import {
  Percent,
  Plus,
  Calendar,
  TrendingUp,
  Tag,
  Clock,
  CheckCircle2,
  AlertCircle,
  Copy,
} from "lucide-react";
import { offers as staticOffers } from "@/data/offers";
import { getProductById } from "@/lib/catalog";
import { useHm } from "@/store/hm";
import { isApiDataSource } from "@/lib/api/http";
import { useAdminResource } from "@/lib/api/adminSync";
import { updateOfferAdminApi } from "@/lib/api/adminCatalogue";
import { AdminLoadState } from "@/components/admin/AdminLoadState";
import { OfferForm } from "@/components/admin/OfferForm";
import type { AdminOfferRow } from "@/lib/api/adminSync";
import type { Offer } from "@/types";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export default function PromotionsPage() {
  const hmOrders = useHm((s) => s.orders);
  const api = isApiDataSource();
  const offerRes = useAdminResource("offers");
  const productRes = useAdminResource("products");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminOfferRow | null>(null);
  const backendOffers: Array<Offer & { active: boolean }> = (offerRes.data ?? []).map((o) => ({
    id: o.offerCode,
    productId: o.productCode,
    cityIds: o.cityCodes,
    type: o.offerType as Offer["type"],
    label: o.label,
    discountPct: o.discountPct,
    startsAt: o.startsAt,
    endsAt: o.endsAt,
    active: o.active,
  }));
  const offers = api ? backendOffers.filter((o) => o.active) : staticOffers;
  const nameOf = (id: string) =>
    api ? (productRes.data?.find((p) => p.productCode === id)?.name ?? id) : (getProductById(id)?.name ?? id);
  const now = Date.now();
  const activeOffers = offers.filter((o) => Date.parse(o.startsAt) <= now && now < Date.parse(o.endsAt));
  const upcomingOffers = offers.filter((o) => Date.parse(o.startsAt) > now);
  const discountedOrders = hmOrders.filter((o) => o.amounts.discount > 0).length;
  const attachRate = hmOrders.length > 0 ? `${Math.round((discountedOrders / hmOrders.length) * 100)}%` : "0%";
  const expiringSoon = activeOffers.filter((o) => Date.parse(o.endsAt) - now < 7 * 86400_000).length;
  const coupons: Array<{ code: string; offer: string; validity: string; usage: string; status: string }> = [];

  const [activeTab, setActiveTab] = useState<"all" | "active" | "upcoming">("all");

  const copyCoupon = (code: string) => {
    navigator.clipboard.writeText(code);
    toast(`Copied coupon code ${code} to clipboard!`);
  };

  return (
    <div className="space-y-6">
      {/* ── 1. Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[10px] uppercase font-bold tracking-widest text-emerald-700">
            Promotions & Campaigns
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-neutral-900 tracking-tight">
            Offers & promotions
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-neutral-500 font-medium">
            Create and manage campaigns, discounts and promotional codes across HyperMart.
          </p>
        </div>

        <button
          onClick={() => {
            if (api) {
              setEditing(null);
              setFormOpen(true);
            } else toast("Promotion builder opened.");
          }}
          className="flex h-11 items-center gap-2 rounded-xl bg-[#0E5E3A] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#0b4d2f] transition cursor-pointer self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          <span>Create offer</span>
        </button>
      </div>

      <AdminLoadState resources={[offerRes, productRes]} what="offers" />
      {api && formOpen && productRes.data && (
        <OfferForm
          key={editing?.offerCode ?? "new"}
          products={productRes.data}
          editing={editing}
          onCancel={() => setFormOpen(false)}
          onDone={() => {
            setFormOpen(false);
            void offerRes.reload();
          }}
        />
      )}

      {/* ── 2. Top Metric Cards ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:gap-4">
        {[
          { title: "Active offers", value: String(activeOffers.length), delta: "Live on storefront", icon: Percent, color: "text-emerald-700 bg-emerald-50" },
          { title: "Upcoming offers", value: String(upcomingOffers.length), delta: "Scheduled", icon: Calendar, color: "text-blue-700 bg-blue-50" },
          { title: "Discount attach rate", value: attachRate, delta: `${discountedOrders} of ${hmOrders.length} orders`, icon: TrendingUp, color: "text-purple-700 bg-purple-50" },
          { title: "Total catalog offers", value: String(offers.length), delta: "Rules configured", icon: Tag, color: "text-amber-700 bg-amber-50" },
          { title: "Expiring within 7d", value: String(expiringSoon), delta: "Window active", icon: Clock, color: "text-rose-700 bg-rose-50" },
        ].map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.title} className="rounded-2xl border border-neutral-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                  {k.title}
                </span>
                <span className={cn("grid h-7 w-7 place-items-center rounded-lg", k.color)}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl font-black text-neutral-900">{k.value}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-neutral-500">{k.delta}</p>
            </div>
          );
        })}
      </div>

      {/* ── 3. Active vs Upcoming Campaigns ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Active Campaigns */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-neutral-900 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-600 animate-pulse" />
              <span>Active campaigns</span>
            </h2>
            <span className="text-xs font-semibold text-neutral-400">{activeOffers.length} live now</span>
          </div>
          <div className="divide-y divide-neutral-100">
            {activeOffers.slice(0, 6).map((c) => {
              
              return (
                <div key={c.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-neutral-900">{nameOf(c.productId)}</p>
                    <p className="text-[11px] text-neutral-500">{c.label} · {c.discountPct}% off</p>
                  </div>
                  <div className="text-right">
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                      Active
                    </span>
                    <p className="text-[10px] text-neutral-400 font-semibold mt-0.5">{c.type}</p>
                    {api && (
                      <span className="mt-1 flex justify-end gap-2 text-[10px] font-bold">
                        <button type="button" onClick={() => { setEditing((offerRes.data ?? []).find((o) => o.offerCode === c.id) ?? null); setFormOpen(true); }} className="text-emerald-700 hover:underline">Edit</button>
                        <button type="button" onClick={() => void updateOfferAdminApi(c.id, { active: false }, "Deactivated from the offers page").then((r) => { toast(r.ok ? `${c.id} deactivated.` : r.error.message); void offerRes.reload(); })} className="text-rose-700 hover:underline">Deactivate</button>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Upcoming Campaigns */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-neutral-900 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-blue-500" />
              <span>Upcoming campaigns</span>
            </h2>
            <span className="text-xs font-semibold text-neutral-400">Scheduled</span>
          </div>
          <div className="divide-y divide-neutral-100">
            {upcomingOffers.length === 0 ? (
              <p className="py-6 text-center text-xs text-neutral-500">No upcoming scheduled offers.</p>
            ) : upcomingOffers.slice(0, 6).map((c) => (
              <div key={c.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-neutral-900">{nameOf(c.productId)}</p>
                  <p className="text-[11px] text-neutral-500">{c.discountPct}% off</p>
                </div>
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-800 border border-blue-200">
                  Scheduled
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── 4. Discount Rules & Coupon Codes ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6">
        {/* Coupon Codes Table */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-neutral-900">Active coupon codes</h2>
            <span className="text-xs font-semibold text-neutral-400">Checkout vouchers</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 text-neutral-400 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2.5">Code</th>
                  <th className="py-2.5">Offer Details</th>
                  <th className="py-2.5">Validity</th>
                  <th className="py-2.5">Redemptions</th>
                  <th className="py-2.5 text-center">Copy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {coupons.map((cpn) => (
                  <tr key={cpn.code} className="hover:bg-neutral-50 transition">
                    <td className="py-3 font-mono font-bold text-emerald-800 text-xs">
                      {cpn.code}
                    </td>
                    <td className="py-3 font-medium text-neutral-800">{cpn.offer}</td>
                    <td className="py-3 text-neutral-500">{cpn.validity}</td>
                    <td className="py-3 font-bold text-neutral-900">{cpn.usage}</td>
                    <td className="py-3 text-center">
                      <button
                        onClick={() => copyCoupon(cpn.code)}
                        className="text-neutral-400 hover:text-emerald-700 transition"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Global Discount Rules */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-neutral-900">Discount rules</h2>
            <span className="text-xs font-semibold text-neutral-400">Cart rules</span>
          </div>
          <div className="space-y-2">
            {[
              { rule: "Cart Value Discount", cond: "Cart ≥ ₹999", benefit: "10% off entire cart", status: "Active" },
              { rule: "Category Discount", cond: "Electronics item in cart", benefit: "15% off electronics", status: "Active" },
              { rule: "First Order Benefit", cond: "New customer phone/email", benefit: "20% off up to ₹200", status: "Active" },
              { rule: "Bulk Purchase Saver", cond: "Buy 3 or more of same SKU", benefit: "15% wholesale discount", status: "Paused" },
            ].map((r) => (
              <div key={r.rule} className="p-3 rounded-xl bg-neutral-50 border border-neutral-200/60 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-neutral-900">{r.rule}</p>
                  <p className="text-[11px] text-neutral-500">{r.cond} → <strong className="text-emerald-800">{r.benefit}</strong></p>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-bold border",
                    r.status === "Active"
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "bg-neutral-200 text-neutral-600 border-neutral-300"
                  )}
                >
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
