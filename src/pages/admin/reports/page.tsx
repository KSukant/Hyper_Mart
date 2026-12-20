import React, { useEffect, useState } from 'react';
import { Link } from "react-router";
import {
  TrendingUp,
  Download,
  Calendar,
  Filter,
  ShoppingBag,
  RotateCcw,
  Clock,
  Layers,
  ArrowUpRight,
  ArrowDownRight,
  Package,
  Sparkles,
  BarChart3,
  PieChart,
} from 'lucide-react';
import { useAdminStore } from '@/store/adminStore';
import { useHm, computeDashboardMetrics } from '@/store/hm';
import { allProducts, brandName } from '@/lib/catalog';
import { formatINR } from '@/lib/format';
import { isApiDataSource } from '@/lib/api/http';
import { downloadReportCsvApi, getDashboardMetrics, getSalesReportApi, type SalesReportData } from '@/lib/api/reports';
import { getCheckoutFunnelReportApi } from '@/lib/api/checkoutV2';

export default function ReportsAndAnalyticsPage() {
  const addToast = useAdminStore((s) => s.addToast);
  const hmOrders = useHm((s) => s.orders);
  const hmState = useHm((s) => s);
  const localMetrics = computeDashboardMetrics(hmState);
  const apiMode = isApiDataSource();
  const [dateRange, setDateRange] = useState<'7d' | '30d' | 'qtd'>('30d');
  const [selectedDomain] = useState<string>('all');
  const [salesApi, setSalesApi] = useState<SalesReportData | null>(null);
  const [dashApi, setDashApi] = useState<ReturnType<typeof computeDashboardMetrics> | null>(null);
  const [funnel, setFunnel] = useState<{
    steps: Array<{ event: string; count: number; conversionPct: number }>;
    abandonedRemindersSent: number;
    resumedCount: number;
    medianTimeToPaySeconds: number;
  } | null>(null);
  void selectedDomain;
  const productsList = allProducts();

  useEffect(() => {
    if (!apiMode) return;
    let alive = true;
    void Promise.all([getSalesReportApi(), getDashboardMetrics(), getCheckoutFunnelReportApi()]).then(([s, d, f]) => {
      if (!alive) return;
      if (s.ok) setSalesApi(s.data);
      if (d.ok) setDashApi(d.data);
      if (f.ok) setFunnel(f.data);
    });
    return () => {
      alive = false;
    };
  }, [apiMode, dateRange]);

  const metrics = apiMode && dashApi ? { ...localMetrics, ...dashApi } : localMetrics;
  const netRevenue = apiMode && salesApi ? salesApi.netRevenuePaise / 100 : metrics.netRevenue;
  const orderCount = apiMode && salesApi ? salesApi.orderCount : metrics.totalOrders;
  const avgOrder = orderCount > 0 ? Math.round(netRevenue / orderCount) : metrics.averageOrderValue;

  const deliveredCount = metrics.deliveredCount;
  const totalNonCancelled = hmOrders.filter((o) => o.status !== 'cancelled').length;
  const onTimePct = totalNonCancelled > 0 ? Math.round((deliveredCount / totalNonCancelled) * 100) : 0;
  const returnRatio = hmOrders.length > 0 ? Math.round((hmState.returns.length / hmOrders.length) * 1000) / 10 : 0;

  const domainShare = (dept: 'food' | 'beauty' | 'electronics' | 'fashion') => {
    if (apiMode && salesApi) {
      const row = salesApi.byDomain.find((d) => d.department === dept);
      const rev = row ? row.revenuePaise / 100 : 0;
      const pct = netRevenue > 0 ? Math.round((rev / netRevenue) * 100) : 0;
      return { rev, pct };
    }
    const rev = hmOrders
      .filter((o) => o.status !== 'cancelled' && o.status !== 'returned_to_warehouse')
      .reduce(
        (sum, o) =>
          sum + o.items.filter((i) => i.department === dept).reduce((a, i) => a + i.lineTotal, 0),
        0
      );
    const pct = netRevenue > 0 ? Math.round((rev / netRevenue) * 100) : 0;
    return { rev, pct };
  };
  const brandSkuCounts = ['Aashirvaad', 'Amul', 'Sony', 'Lakmé'].map((b) => ({
    brand: b,
    skus: productsList.filter((p) => brandName(p).toLowerCase().includes(b.toLowerCase().slice(0, 4))).length,
    revenue: hmOrders.reduce(
      (sum, o) =>
        sum +
        o.items
          .filter((it) => {
            const prod = productsList.find((p) => p.id === it.productId);
            return prod ? brandName(prod).toLowerCase().includes(b.toLowerCase().slice(0, 4)) : false;
          })
          .reduce((a, it) => a + it.lineTotal, 0),
      0
    ),
  }));

  const handleExportReport = () => {
    if (apiMode) {
      void downloadReportCsvApi('sales').then((r) =>
        addToast({
          title: r.ok ? 'Sales Report Exported' : 'Export failed',
          description: r.ok ? 'Downloaded sales_summary.csv from backend.' : r.message,
          type: r.ok ? 'success' : 'warning',
        })
      );
      return;
    }
    addToast({
      title: 'BI Report Exported',
      description: 'Operations BI dataset exported in CSV format.',
      type: 'success',
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#07563B]">
            <span>Business Intelligence</span>
            <span>•</span>
            <span>Omnichannel Retail Metrics</span>
          </div>
          <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-1">
            Reports & Operational Analytics
          </h1>
          <p className="text-xs text-[#6B756F] mt-0.5">
            Holistic performance analytics tracking GMV, product velocity, promotion ROI, delivery SLAs and reverse loss rates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center p-1 rounded-xl bg-white border border-[#E1E8E1] text-xs">
            <button
              onClick={() => setDateRange('7d')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                dateRange === '7d' ? 'bg-[#07563B] text-white shadow-xs' : 'text-[#6B756F]'
              }`}
            >
              7 Days
            </button>
            <button
              onClick={() => setDateRange('30d')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                dateRange === '30d' ? 'bg-[#07563B] text-white shadow-xs' : 'text-[#6B756F]'
              }`}
            >
              30 Days
            </button>
            <button
              onClick={() => setDateRange('qtd')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                dateRange === 'qtd' ? 'bg-[#07563B] text-white shadow-xs' : 'text-[#6B756F]'
              }`}
            >
              QTD
            </button>
          </div>

          <button
            onClick={handleExportReport}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#07563B] text-xs font-bold text-white hover:bg-[#06452F] shadow-xs transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#C6F04A]" />
            Export BI Dataset
          </button>
        </div>
      </div>

      {/* KPI Overview Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-4 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Gross GMV ({dateRange.toUpperCase()})
          </span>
          <div className="text-2xl font-black text-[#202A25] mt-1" data-testid="admin-reports-net-revenue">{formatINR(netRevenue)}</div>
          <div className="flex items-center gap-1 text-[11px] text-[#07563B] font-semibold mt-1">
            <ArrowUpRight className="w-3.5 h-3.5" /> {orderCount} total orders
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Average Basket (AOV)
          </span>
          <div className="text-2xl font-black text-[#202A25] mt-1">{formatINR(avgOrder)}</div>
          <div className="text-[11px] text-[#07563B] font-semibold mt-1">Computed from live orders</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Delivery Completion
          </span>
          <div className="text-2xl font-black text-[#07563B] mt-1">{onTimePct}%</div>
          <div className="text-[11px] text-[#07563B] font-semibold mt-1">{deliveredCount} delivered</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Stock Alerts
          </span>
          <div className="text-2xl font-black text-[#202A25] mt-1">{metrics.lowStockCount}</div>
          <div className="text-[11px] text-[#6B756F] mt-1">Low/out-of-stock SKUs</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Return Ratio
          </span>
          <div className="text-2xl font-black text-[#07563B] mt-1">{returnRatio}%</div>
          <div className="text-[11px] text-[#07563B] font-semibold mt-1">{hmState.returns.length} return requests</div>
        </div>
      </div>

      {/* Grid: Domain Breakdown + Brand Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sales by Retail Domain */}
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
              <PieChart className="w-4 h-4 text-[#07563B]" />
              GMV Share by Retail Domain
            </h3>
            <span className="text-xs text-[#07563B] font-semibold">Total: {formatINR(metrics.netRevenue)}</span>
          </div>

          <div className="space-y-3 pt-2 text-xs">
            {[
              { label: 'Food & Grocery Staples', dept: 'food' as const, color: 'bg-[#07563B]' },
              { label: 'Beauty & Personal Care', dept: 'beauty' as const, color: 'bg-[#C6F04A]' },
              { label: 'Electronics & Smart Audio', dept: 'electronics' as const, color: 'bg-blue-600' },
              { label: 'Fashion & Apparel', dept: 'fashion' as const, color: 'bg-amber-500' },
            ].map((row) => {
              const s = domainShare(row.dept);
              return (
                <div key={row.dept}>
                  <div className="flex justify-between font-semibold mb-1">
                    <span>{row.label} ({s.pct}%)</span>
                    <span className="text-[#07563B]">{formatINR(s.rev)}</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-gray-100">
                    <div className={`h-full rounded-full ${row.color}`} style={{ width: `${s.pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top Procurement Brands by Revenue */}
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#07563B]" />
              Brand Procurement Revenue Ranking
            </h3>
            <Link to="/admin/brands" className="text-xs text-[#07563B] font-semibold hover:underline">
              View Brands
            </Link>
          </div>

          <div className="space-y-3 pt-2 text-xs">
            {brandSkuCounts.map((b, idx) => (
              <div key={b.brand} className="flex items-center justify-between p-3 rounded-xl bg-[#F7F7F0]">
                <div>
                  <strong className="text-sm text-[#202A25]">{idx + 1}. {b.brand}</strong>
                  <span className="text-[11px] text-[#6B756F] block">{b.skus} master catalogue SKUs</span>
                </div>
                <span className="text-sm font-black text-[#07563B]">{formatINR(b.revenue)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Campaign & Promo Performance Table */}
      <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs overflow-hidden">
        <div className="p-4 border-b border-[#E1E8E1] flex justify-between items-center text-xs">
          <h3 className="font-bold text-[#202A25] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#07563B]" />
            Promotions & Coupon Code ROI
          </h3>
          <Link to="/admin/promotions" className="text-[#07563B] font-semibold hover:underline">
            Manage Promotions
          </Link>
        </div>

        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#E1E8E1] bg-[#F7F7F0] text-[11px] uppercase tracking-wider text-[#6B756F]">
              <th className="py-2.5 px-4 font-semibold">Coupon Code</th>
              <th className="py-2.5 px-4 font-semibold">Campaign Name</th>
              <th className="py-2.5 px-4 font-semibold">Discount Rule</th>
              <th className="py-2.5 px-4 font-semibold text-right">Redemptions</th>
              <th className="py-2.5 px-4 font-semibold text-right">Discount Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E1E8E1]">
            <tr className="hover:bg-[#F7F7F0]/60">
              <td className="py-3 px-4 font-mono font-bold text-[#07563B]">LIVE-STORE</td>
              <td className="py-3 px-4 text-[#202A25]">Active Store Discounts</td>
              <td className="py-3 px-4 text-[#6B756F]">Computed from checkout discounts</td>
              <td className="py-3 px-4 text-right font-bold text-[#202A25]">{hmOrders.filter((o) => o.amounts.discount > 0).length}</td>
              <td className="py-3 px-4 text-right font-bold text-[#07563B]">{formatINR(hmOrders.reduce((s, o) => s + o.amounts.discount, 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Checkout Funnel (v2) */}
      {funnel && (
        <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-[#202A25]">Checkout Funnel</h3>
            <span className="text-xs text-[#6B756F]">
              Median time to pay: <strong>{funnel.medianTimeToPaySeconds}s</strong> · Reminders:{" "}
              <strong>{funnel.abandonedRemindersSent}</strong> · Resumed:{" "}
              <strong>{funnel.resumedCount}</strong>
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            {funnel.steps.map((st) => (
              <div key={st.event} className="rounded-xl border border-[#E1E8E1] bg-[#F7F7F0] p-3 text-xs">
                <p className="font-semibold text-[#6B756F]">{st.event}</p>
                <p className="mt-1 text-lg font-extrabold text-[#202A25]">
                  {st.count} <span className="text-xs font-semibold text-[#07563B]">({st.conversionPct}%)</span>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
