import { useShallow } from "zustand/react/shallow";

import { useState } from "react";
import { Link } from "react-router";
import {
  Boxes,
  Lock,
  Package,
  AlertTriangle,
  Ban,
  Download,
  Filter,
  Search,
  CheckCircle2,
  ChevronRight,
  TrendingUp,
} from "lucide-react";
import { useAdminStore } from "@/store/adminStore";
import { brands, products } from "@/data/catalog";
import { useHm, availableOf } from "@/store/hm";
import { toast } from "@/components/ui/primitives";
import { adminHoldBatchApi, adminReleaseBatchApi } from "@/lib/api/genuineProof";
import { cn } from "@/lib/cn";

export default function InventoryOverviewPage() {
  const { activeFacility, setActiveFacility } = useAdminStore(useShallow((s) => ({ activeFacility: s.activeFacility, setActiveFacility: s.setActiveFacility })));
  const [domainFilter, setDomainFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [batchIdInput, setBatchIdInput] = useState("");
  const [batchReason, setBatchReason] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const hmStock = useHm((s) => s.stock);
  const saleableQty = hmStock.reduce((s, r) => s + availableOf(r), 0);
  const reservedQty = hmStock.reduce((s, r) => s + r.reserved, 0);
  const packedQty = hmStock.reduce((s, r) => s + r.packed, 0);
  const damagedQty = hmStock.reduce((s, r) => s + r.damaged, 0);
  const pickedQty = hmStock.reduce((s, r) => s + r.picked, 0);
  const totalQty = saleableQty + reservedQty + packedQty + damagedQty + pickedQty;
  const pctFor = (dept: string) => {
    const qty = hmStock.filter((r) => r.department === dept).reduce((s, r) => s + r.onHand, 0);
    return totalQty > 0 ? Math.round((qty / totalQty) * 100) : 0;
  };
  const topBrandStock = brands
    .map((b) => {
      const pIds = new Set(products.filter((p) => p.brandId === b.id).map((p) => p.id));
      const units = hmStock.filter((r) => pIds.has(r.productId)).reduce((s, r) => s + r.onHand, 0);
      return { b: b.name, val: units.toLocaleString("en-IN"), units };
    })
    .filter((x) => x.units > 0)
    .sort((a, b) => b.units - a.units)
    .slice(0, 5);

  const healthyUnits = hmStock.filter((r) => availableOf(r) > r.reorderLevel).reduce((s, r) => s + availableOf(r), 0);
  const watchUnits = hmStock.filter((r) => availableOf(r) > 0 && availableOf(r) <= r.reorderLevel).reduce((s, r) => s + availableOf(r), 0);
  const atRiskUnits = hmStock.filter((r) => availableOf(r) === 0 || r.damaged > 0).reduce((s, r) => s + r.damaged, 0);
  const hTotal = healthyUnits + watchUnits + atRiskUnits || 1;
  const healthyPct = Math.round((healthyUnits / hTotal) * 100);
  const watchPct = Math.round((watchUnits / hTotal) * 100);
  const atRiskPct = Math.max(0, 100 - healthyPct - watchPct);

  const stockRows = hmStock.map((r) => {
    const prod = products.find((p) => p.id === r.productId);
    const brandName = brands.find((b) => b.id === prod?.brandId)?.name ?? "HyperMart";
    const avail = availableOf(r);
    return {
      sku: r.barcode,
      name: r.name,
      brand: brandName,
      domain: r.department,
      warehouse: "Coimbatore DC",
      saleable: avail,
      reserved: r.reserved,
      packed: r.packed,
      damaged: r.damaged,
      held: r.picked,
      total: r.onHand,
      status: avail === 0 ? "At risk" : avail <= r.reorderLevel ? "Watch" : "Healthy",
    };
  });

  const filteredRows = stockRows.filter((r) => {
    if (domainFilter !== "all" && r.domain !== domainFilter) return false;
    if (search && !r.name.toLowerCase().includes(search.toLowerCase()) && !r.sku.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* ── 1. Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[10px] uppercase font-bold tracking-widest text-emerald-700">
            Supply Chain & Storage
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-neutral-900 tracking-tight">
            Inventory overview
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-neutral-500 font-medium">
            Live view of stock at Coimbatore DC across domains and brands.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 items-center rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs font-bold text-neutral-700">
            Coimbatore DC
          </span>

          <Link
            to="/portal/inventory/ledger"
            className="flex h-10 items-center gap-2 rounded-xl bg-[#0E5E3A] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#0b4d2f] transition cursor-pointer"
          >
            <span>Stock Ledger</span>
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {/* ── 2. Five Stock State Cards ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:gap-4">
        {[
          { title: "Saleable stock", value: saleableQty.toLocaleString("en-IN"), delta: `${hmStock.length} active SKUs`, icon: Boxes, color: "text-emerald-700 bg-emerald-50" },
          { title: "Reserved stock", value: reservedQty.toLocaleString("en-IN"), delta: "Committed to orders", icon: Lock, color: "text-blue-700 bg-blue-50" },
          { title: "Packed stock", value: packedQty.toLocaleString("en-IN"), delta: "Ready / QC", icon: Package, color: "text-purple-700 bg-purple-50" },
          { title: "Damaged stock", value: damagedQty.toLocaleString("en-IN"), delta: "Quarantined", icon: AlertTriangle, color: "text-rose-700 bg-rose-50" },
          { title: "Picked stock", value: pickedQty.toLocaleString("en-IN"), delta: "At packing stations", icon: Ban, color: "text-amber-700 bg-amber-50" },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.title} className="rounded-2xl border border-neutral-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                  {s.title}
                </span>
                <span className={cn("grid h-7 w-7 place-items-center rounded-lg", s.color)}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl font-black text-neutral-900">{s.value}</p>
              <p className="mt-0.5 text-[10px] font-semibold text-neutral-500">{s.delta}</p>
            </div>
          );
        })}
      </div>

      {/* ── 3. Distribution Charts & Health Gauge ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Stock by Domain */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-neutral-900">Stock by domain</h3>
            <span className="text-[10px] text-neutral-400 font-semibold uppercase">{totalQty.toLocaleString("en-IN")} units</span>
          </div>
          <div className="space-y-2">
            {[
              { d: "Food & Groceries", pct: pctFor("food") },
              { d: "Fashion & Apparel", pct: pctFor("fashion") },
              { d: "Beauty & Personal Care", pct: pctFor("beauty") },
              { d: "Electronics", pct: pctFor("electronics") },
            ].map((d) => (
              <div key={d.d} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-neutral-700">{d.d}</span>
                  <span className="font-bold text-neutral-900">{d.pct}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div className="h-full rounded-full bg-emerald-700" style={{ width: `${d.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Stock by Brand */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-neutral-900">Stock by brand</h3>
            <span className="text-[10px] text-neutral-400 font-semibold uppercase">Top brands</span>
          </div>
          <div className="space-y-2">
            {topBrandStock.map((b) => (
              <div key={b.b} className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 border border-neutral-100 text-xs">
                <span className="font-semibold text-neutral-800">{b.b}</span>
                <span className="font-mono font-bold text-neutral-900">{b.val} units</span>
              </div>
            ))}
          </div>
        </div>

        {/* Inventory Health Gauge */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-4 flex flex-col justify-between">
          <div>
            <h3 className="text-xs font-bold text-neutral-900">Inventory health</h3>
            <p className="text-[11px] text-neutral-500">Overall risk assessment across storage locations</p>
          </div>

          <div className="space-y-3">
            <div className="flex justify-between items-center text-xs">
              <span className="flex items-center gap-2 font-bold text-emerald-800">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                Healthy ({healthyPct}%)
              </span>
              <span className="font-mono text-neutral-600 font-semibold">{healthyUnits.toLocaleString("en-IN")} units</span>
            </div>
            <div className="flex justify-between items-center text-xs">
              <span className="flex items-center gap-2 font-bold text-amber-800">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Watch ({watchPct}%)
              </span>
              <span className="font-mono text-neutral-600 font-semibold">{watchUnits.toLocaleString("en-IN")} units</span>
            </div>
            <div className="flex justify-between items-center text-xs">
              <span className="flex items-center gap-2 font-bold text-rose-800">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                At risk ({atRiskPct}%)
              </span>
              <span className="font-mono text-neutral-600 font-semibold">{atRiskUnits.toLocaleString("en-IN")} units</span>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full bg-neutral-200 flex overflow-hidden">
            <div className="bg-emerald-600 h-full" style={{ width: `${healthyPct}%` }} />
            <div className="bg-amber-500 h-full" style={{ width: `${watchPct}%` }} />
            <div className="bg-rose-500 h-full" style={{ width: `${atRiskPct}%` }} />
          </div>
        </div>
      </div>

      {/* ── 4. Stock Details Table ── */}
      <div className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-2xs space-y-3 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-neutral-900">Stock details</h2>
            <p className="text-xs text-neutral-500">Real-time SKU quantities by storage state.</p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by SKU or name..."
              className="h-9 w-60 rounded-xl border border-neutral-200 px-3 text-xs placeholder-neutral-400 focus:outline-none focus:border-emerald-700"
            />
            <button
              onClick={() => toast("CSV export is coming soon.")}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-700 shadow-2xs hover:bg-neutral-50 transition"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 text-neutral-400 font-bold uppercase text-[10px]">
              <tr>
                <th className="py-2.5 px-2">SKU</th>
                <th className="py-2.5 px-2">Product Name</th>
                <th className="py-2.5 px-2">Brand</th>
                <th className="py-2.5 px-2">Warehouse</th>
                <th className="py-2.5 px-2 text-right">Saleable</th>
                <th className="py-2.5 px-2 text-right">Reserved</th>
                <th className="py-2.5 px-2 text-right">Packed</th>
                <th className="py-2.5 px-2 text-right">Damaged</th>
                <th className="py-2.5 px-2 text-right">Held</th>
                <th className="py-2.5 px-2 text-right">Total</th>
                <th className="py-2.5 px-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredRows.map((r) => (
                <tr key={r.sku} className="hover:bg-neutral-50 transition">
                  <td className="py-3 px-2 font-mono font-bold text-neutral-700">{r.sku}</td>
                  <td className="py-3 px-2 font-bold text-neutral-900">{r.name}</td>
                  <td className="py-3 px-2 text-neutral-600">{r.brand}</td>
                  <td className="py-3 px-2 font-medium text-emerald-800">{r.warehouse}</td>
                  <td className="py-3 px-2 text-right font-bold text-emerald-700">{r.saleable}</td>
                  <td className="py-3 px-2 text-right text-neutral-600">{r.reserved}</td>
                  <td className="py-3 px-2 text-right text-neutral-600">{r.packed}</td>
                  <td className="py-3 px-2 text-right text-rose-600">{r.damaged}</td>
                  <td className="py-3 px-2 text-right text-amber-600">{r.held}</td>
                  <td className="py-3 px-2 text-right font-black text-neutral-900">{r.total}</td>
                  <td className="py-3 px-3 text-center">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold border",
                        r.status === "Healthy" && "bg-emerald-50 text-emerald-800 border-emerald-200",
                        r.status === "Watch" && "bg-amber-50 text-amber-800 border-amber-200",
                        r.status === "At risk" && "bg-rose-50 text-rose-800 border-rose-200"
                      )}
                    >
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-2xl border border-neutral-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-extrabold text-neutral-900">Batch Hold / Release (Genuine Proof)</h2>
        <p className="text-xs text-neutral-500">
          Place a stock batch on hold to exclude it from picking &amp; PDP display, or release it after verification.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={batchIdInput}
            onChange={(e) => setBatchIdInput(e.target.value)}
            placeholder="Stock Batch UUID"
            className="h-9 min-w-[240px] rounded-xl border border-neutral-200 px-3 font-mono text-xs"
          />
          <input
            value={batchReason}
            onChange={(e) => setBatchReason(e.target.value)}
            placeholder="Reason (e.g. QC audit / brand cleared)"
            className="h-9 flex-1 min-w-[200px] rounded-xl border border-neutral-200 px-3 text-xs"
          />
          <button
            type="button"
            disabled={batchBusy || !batchIdInput.trim() || batchReason.trim().length < 2}
            onClick={async () => {
              setBatchBusy(true);
              const r = await adminHoldBatchApi(batchIdInput.trim(), batchReason.trim());
              setBatchBusy(false);
              if (r.ok) toast(`Batch ${r.data.batchNo} placed on hold.`);
              else toast(r.error.message || "Hold failed");
            }}
            className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            Hold Batch
          </button>
          <button
            type="button"
            disabled={batchBusy || !batchIdInput.trim() || batchReason.trim().length < 2}
            onClick={async () => {
              setBatchBusy(true);
              const r = await adminReleaseBatchApi(batchIdInput.trim(), batchReason.trim());
              setBatchBusy(false);
              if (r.ok) toast(`Batch ${r.data.batchNo} released to active.`);
              else toast(r.error.message || "Release failed");
            }}
            className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Release Batch
          </button>
        </div>
      </div>
    </div>
  );
}
