import { useCallback, useEffect, useState } from "react";
import { PhoneCall, RefreshCw } from "lucide-react";
import {
  getAdminPhoneOrdersReportApi,
  listAdminPhoneOrdersApi,
  type AdminPhoneOrderRow,
  type AdminPhoneOrdersReport,
} from "@/lib/api/phoneOrders";
import { formatINR } from "@/lib/format";

export function PhoneOrdersReportView() {
  const [report, setReport] = useState<AdminPhoneOrdersReport | null>(null);
  const [rows, setRows] = useState<AdminPhoneOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [assistantFilter, setAssistantFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const [repRes, listRes] = await Promise.all([
      getAdminPhoneOrdersReportApi(),
      listAdminPhoneOrdersApi({
        status: statusFilter || undefined,
        assistant: assistantFilter || undefined,
      }),
    ]);
    setLoading(false);
    if (repRes.ok) setReport(repRes.data);
    if (listRes.ok) setRows(listRes.data.items);
  }, [statusFilter, assistantFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const kpis = [
    { label: "Total phone orders", value: report?.totalOrders ?? 0 },
    { label: "Confirmed", value: report?.confirmedOrders ?? 0 },
    { label: "Expired drafts", value: report?.expiredDrafts ?? 0 },
    { label: "OTP failures", value: report?.otpFailures ?? 0 },
    { label: "Duplicates flagged", value: report?.duplicatesFlagged ?? 0 },
    { label: "Link conversion", value: `${report?.paymentLinkConversionPct ?? 0}%` },
  ];

  return (
    <div className="min-h-screen bg-[#FAF8F2] p-4 md:p-6 space-y-6">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#EAF7EF] text-[#073922] grid place-items-center">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#073922]">Phone Orders Report</h1>
            <p className="text-xs text-[#6B7280]">Assistant performance, OTP health, duplicates & payment link conversion</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] bg-white text-sm font-semibold hover:bg-[#F3F4F6] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {/* KPI Grid */}
      <div className="max-w-7xl mx-auto grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white border border-[#E5E7EB] rounded-2xl p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">{k.label}</div>
            <div className="text-2xl font-extrabold text-[#073922] mt-1">{loading ? "—" : k.value}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="max-w-7xl mx-auto flex flex-wrap gap-3 bg-white border border-[#E5E7EB] rounded-2xl p-4">
        <input
          type="text"
          value={assistantFilter}
          onChange={(e) => setAssistantFilter(e.target.value)}
          placeholder="Filter by assistant ID or name..."
          aria-label="Filter by assistant"
          className="min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm bg-white"
        >
          <option value="">All statuses</option>
          <option value="awaiting_payment">Awaiting payment</option>
          <option value="confirmed">Confirmed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {/* Orders Table */}
      <div className="max-w-7xl mx-auto bg-white border border-[#E5E7EB] rounded-2xl overflow-x-auto shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#FAF8F2] border-b border-[#E5E7EB] text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
            <tr>
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Assistant</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F3F4F6]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                  {loading ? "Loading phone orders..." : "No phone orders match the current filters."}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.orderCode}>
                  <td className="px-4 py-3 font-bold text-[#073922]">
                    {r.orderCode}
                    {r.duplicateFlagged && (
                      <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] bg-amber-100 text-amber-800">
                        Dup confirmed
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">{r.assistantName}</td>
                  <td className="px-4 py-3">
                    {r.customerFirstName || "Customer"} · <span className="text-[#6B7280]">{r.phoneMasked}</span>
                  </td>
                  <td className="px-4 py-3 uppercase text-xs font-bold">{r.status.replace(/_/g, " ")}</td>
                  <td className="px-4 py-3 text-xs">
                    {r.paymentMethod} ({r.paymentStatus})
                  </td>
                  <td className="px-4 py-3 text-right font-bold">{formatINR(r.totalPaise / 100)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
