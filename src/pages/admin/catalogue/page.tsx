import { useEffect, useState } from "react";
import { Link } from "react-router";
import { apiRequest } from "@/lib/api/http";
import { toast } from "@/components/ui/primitives";
import {
  FolderKanban,
  Package,
  Plus,
  ArrowRight,
  TrendingUp,
  Tag,
  CheckCircle2,
  Clock,
  Ban,
  FileEdit,
  Building,
  Sparkles,
} from "lucide-react";
import { brands as masterBrands, products as masterProducts } from "@/data/catalog";
import { useAdminProducts } from "@/lib/api/useAdminProducts";
import { useAdminResource } from "@/lib/api/adminSync";
import { AdminLoadState } from "@/components/admin/AdminLoadState";
import { useHm } from "@/store/hm";

export default function CatalogueOverviewPage() {
  const api = true;
  const { products: adminProducts, resources } = useAdminProducts();
  const brandRes = useAdminResource("brands");
  const brands = api ? (brandRes.data ?? []) : masterBrands;
  const products = api ? adminProducts.map((p) => ({ department: p.domain })) : masterProducts;
  const hmAudit = useHm((s) => s.auditLog);
  const audit = hmAudit.filter((a) => a.entity === "catalog" || a.action.includes("catalog"));
  const hmStock = useHm((s) => s.stock);
  const [foodItems, setFoodItems] = useState<
    Array<{
      productCode: string;
      name: string;
      storage: string;
      complaintClass: string;
      typicalShelfLifeDays: number | null;
      shelfLifeAfterOpening: string;
      allergens: string[];
      completeness: { filled: number; total: number };
    }>
  >([]);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [editStorage, setEditStorage] = useState("ambient");
  const [editComplaintClass, setEditComplaintClass] = useState("shortLife");
  const [editDays, setEditDays] = useState("");
  const [editAfterOpen, setEditAfterOpen] = useState("");
  const [editAllergens, setEditAllergens] = useState("");

  useEffect(() => {
    void apiRequest<{ items: typeof foodItems }>("GET", "/admin/catalogue/food-details").then(
      (res) => {
        if (res.ok) setFoodItems(res.data.items ?? []);
      }
    );
  }, []);
  const foodCount = products.filter((p) => p.department === "food").length;
  const beautyCount = products.filter((p) => p.department === "beauty").length;
  const electronicsCount = products.filter((p) => p.department === "electronics").length;
  const fashionCount = products.filter((p) => p.department === "fashion").length;
  const activeCount = adminProducts.filter((p) => p.status === "Active").length;
  const draftCount = adminProducts.filter((p) => p.status === "Draft").length;
  const totalCount = adminProducts.length || 1;
  const activePct = Math.round((activeCount / totalCount) * 100);
  const draftPct = Math.round((draftCount / totalCount) * 100);

  const kpis = [
    { title: "Total active products", value: String(activeCount), delta: `${api ? adminProducts.reduce((n, p) => n + p.variants.length, 0) : hmStock.length} active Coimbatore SKUs`, icon: Package, color: "text-emerald-700 bg-emerald-50" },
    { title: "Pending approvals", value: "0", delta: "Queue clear", icon: Clock, color: "text-amber-700 bg-amber-50" },
    { title: "Draft / Inactive", value: String(draftCount), delta: `${draftCount} hidden from storefront`, icon: Ban, color: "text-rose-700 bg-rose-50" },
    { title: "Brands onboarded", value: String(brands.length), delta: "Verified brands", icon: Building, color: "text-blue-700 bg-blue-50" },
  ];

  const domains = [
    { name: "Food & groceries", count: `${foodCount} products`, color: "border-emerald-300 bg-emerald-50/40 text-emerald-950", href: "/admin/products?domain=food" },
    { name: "Beauty & Personal", count: `${beautyCount} products`, color: "border-pink-300 bg-pink-50/40 text-pink-950", href: "/admin/products?domain=beauty" },
    { name: "Electronics", count: `${electronicsCount} products`, color: "border-blue-300 bg-blue-50/40 text-blue-950", href: "/admin/products?domain=electronics" },
    { name: "Fashion & Apparel", count: `${fashionCount} products`, color: "border-purple-300 bg-purple-50/40 text-purple-950", href: "/admin/products?domain=fashion" },
  ];

  return (
    <div className="space-y-6">
      <AdminLoadState resources={[...resources, brandRes]} what="the catalogue" />
      {/* ── 1. Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-neutral-900 tracking-tight">
            Catalogue overview
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-neutral-500 font-medium">
            Manage products, brands and departmental coverage across HyperMart.
          </p>
        </div>

        <Link
          to="/admin/products/new"
          className="flex h-11 items-center gap-2 rounded-xl bg-[#0E5E3A] px-4 text-xs font-bold text-white shadow-sm transition hover:bg-[#0b4d2f] active:scale-[0.98] cursor-pointer self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          <span>Add product</span>
        </Link>
      </div>

      {/* ── 2. Top Metrics ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.title} className="rounded-2xl border border-neutral-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                  {kpi.title}
                </span>
                <span className={`grid h-7 w-7 place-items-center rounded-lg ${kpi.color}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl font-black text-neutral-900">{kpi.value}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-emerald-600">{kpi.delta}</p>
            </div>
          );
        })}
      </div>

      {/* ── 3. Shop by Domain Cards ── */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">Explore by domain</h2>
          <Link to="/admin/products" className="text-xs font-bold text-emerald-700 hover:underline">
            View all domains →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {domains.map((dom) => (
            <Link
              key={dom.name}
              to={dom.href}
              className={`rounded-2xl border p-4 shadow-2xs transition hover:-translate-y-0.5 hover:shadow-md cursor-pointer flex items-center justify-between ${dom.color}`}
            >
              <div>
                <p className="font-display text-base font-extrabold">{dom.name}</p>
                <p className="text-xs opacity-75 font-medium mt-0.5">{dom.count}</p>
              </div>
              <ArrowRight className="h-4 w-4 opacity-70" />
            </Link>
          ))}
        </div>
      </div>

      {/* ── 4. Two-Column Breakdown: Product Status Donut & Category Coverage ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.3fr] gap-6">
        {/* Status Distribution */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
          <h3 className="font-display text-base font-bold text-neutral-900">Product status breakdown</h3>
          <div className="space-y-3">
            {[
              { status: "Active in Storefront", pct: activePct, count: String(activeCount), color: "bg-emerald-600" },
              { status: "Pending QA Approval", pct: 0, count: "0", color: "bg-amber-500" },
              { status: "Restricted / Suspended", pct: 0, count: "0", color: "bg-rose-500" },
              { status: "Draft", pct: draftPct, count: String(draftCount), color: "bg-neutral-300" },
            ].map((s) => (
              <div key={s.status} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-neutral-700">{s.status}</span>
                  <span className="font-bold text-neutral-900">
                    {s.count} ({s.pct}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div className={`h-full rounded-full ${s.color}`} style={{ width: `${s.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Category Coverage Grid */}
        <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
          <h3 className="font-display text-base font-bold text-neutral-900">Top category coverage</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { name: "Food & Pantry", count: `${foodCount} items`, domain: "Food" },
              { name: "Personal Care", count: `${beautyCount} items`, domain: "Beauty" },
              { name: "Fashion & Apparel", count: `${fashionCount} items`, domain: "Fashion" },
              { name: "Tech & Appliances", count: `${electronicsCount} items`, domain: "Electronics" },
            ].map((c) => (
              <div key={c.name} className="rounded-xl border border-neutral-200/70 bg-neutral-50/60 p-3">
                <p className="text-xs font-bold text-neutral-900">{c.name}</p>
                <p className="text-[11px] text-neutral-500 font-medium">{c.count}</p>
                <span className="mt-1 inline-block text-[9px] font-bold uppercase tracking-wider text-emerald-700">
                  {c.domain}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── 5. Recent Catalogue Activity ── */}
      <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
        <h3 className="font-display text-base font-bold text-neutral-900">Recent catalogue updates</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-200 text-neutral-400 font-bold uppercase text-[10px]">
                <th className="py-2.5">Time</th>
                <th className="py-2.5">Item</th>
                <th className="py-2.5">Type</th>
                <th className="py-2.5">Details</th>
                <th className="py-2.5">Status</th>
                <th className="py-2.5">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {audit.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-neutral-500">
                    No catalogue activity yet — changes appear here when admins edit items.
                  </td>
                </tr>
              ) : (
                  audit.slice(0, 10).map((row) => (
                  <tr key={row.id} className="hover:bg-neutral-50 transition">
                    <td className="py-3 text-neutral-400 font-medium">{new Date(row.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                    <td className="py-3 font-bold text-neutral-900">{row.entityId}</td>
                    <td className="py-3 text-neutral-600">{row.role}</td>
                    <td className="py-3 text-neutral-500">{row.action}</td>
                    <td className="py-3">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        Logged
                      </span>
                    </td>
                    <td className="py-3 font-semibold text-neutral-700">{row.actor}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Food Details Editor */}
      <div className="rounded-3xl border border-neutral-200/80 bg-white p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-extrabold text-neutral-900">
              Food details &amp; shelf-life completeness
            </h2>
            <p className="text-xs text-neutral-500">
              Manage storage, complaint class, typical shelf life, and allergens for food items.
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
            {foodItems.length} food items
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-100 text-[11px] font-bold uppercase text-neutral-400">
                <th className="py-2.5">Product</th>
                <th className="py-2.5">Storage</th>
                <th className="py-2.5">Class</th>
                <th className="py-2.5">Completeness</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {foodItems.slice(0, 12).map((fi) => (
                <tr key={fi.productCode}>
                  <td className="py-2.5 font-bold text-neutral-900">{fi.name}</td>
                  <td className="py-2.5 capitalize text-neutral-600">{fi.storage}</td>
                  <td className="py-2.5 text-neutral-600">{fi.complaintClass}</td>
                  <td className="py-2.5">
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-bold">
                      {fi.completeness.filled}/{fi.completeness.total}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCode(fi.productCode);
                        setEditStorage(fi.storage);
                        setEditComplaintClass(fi.complaintClass);
                        setEditDays(fi.typicalShelfLifeDays ? String(fi.typicalShelfLifeDays) : "");
                        setEditAfterOpen(fi.shelfLifeAfterOpening || "");
                        setEditAllergens((fi.allergens || []).join(", "));
                      }}
                      className="font-bold text-emerald-700 hover:underline"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editingCode && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <strong className="text-xs font-extrabold text-neutral-900">
                Editing {editingCode}
              </strong>
              <button
                type="button"
                onClick={() => setEditingCode(null)}
                className="text-xs font-bold text-neutral-500 hover:text-neutral-900"
              >
                Cancel
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <select
                value={editStorage}
                onChange={(e) => setEditStorage(e.target.value)}
                className="rounded-lg border border-neutral-300 bg-white px-2.5 py-2"
              >
                <option value="ambient">Ambient</option>
                <option value="chilled">Chilled</option>
                <option value="frozen">Frozen</option>
              </select>
              <select
                value={editComplaintClass}
                onChange={(e) => setEditComplaintClass(e.target.value)}
                className="rounded-lg border border-neutral-300 bg-white px-2.5 py-2"
              >
                <option value="fresh">Fresh (12h)</option>
                <option value="shortLife">Short-life (24h)</option>
              </select>
              <input
                type="number"
                placeholder="Typical days"
                value={editDays}
                onChange={(e) => setEditDays(e.target.value)}
                className="rounded-lg border border-neutral-300 bg-white px-2.5 py-2"
              />
              <input
                type="text"
                placeholder="Allergens (comma-separated)"
                value={editAllergens}
                onChange={(e) => setEditAllergens(e.target.value)}
                className="rounded-lg border border-neutral-300 bg-white px-2.5 py-2"
              />
            </div>
            <div className="flex items-center gap-3">
              <input
                type="text"
                placeholder="After opening guidance"
                value={editAfterOpen}
                onChange={(e) => setEditAfterOpen(e.target.value)}
                className="flex-1 rounded-lg border border-neutral-300 bg-white px-2.5 py-2 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await apiRequest<{ completeness: { filled: number; total: number } }>(
                    "PUT",
                    `/admin/catalogue/products/${encodeURIComponent(editingCode)}/food-details`,
                    {
                      storage: editStorage,
                      complaintClass: editComplaintClass,
                      ...(editDays ? { typicalShelfLifeDays: Number(editDays) } : {}),
                      shelfLifeAfterOpening: editAfterOpen || undefined,
                      allergens: editAllergens
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                  );
                  if (res.ok) {
                    toast("Food details saved");
                    setFoodItems((prev) =>
                      prev.map((x) =>
                        x.productCode === editingCode
                          ? {
                              ...x,
                              storage: editStorage,
                              complaintClass: editComplaintClass,
                              completeness: res.data.completeness,
                            }
                          : x
                      )
                    );
                    setEditingCode(null);
                  } else {
                    toast(res.error.message || "Failed to save", "error");
                  }
                }}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
              >
                Save details
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
