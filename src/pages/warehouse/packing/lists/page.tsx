import React, { useState } from "react";
import { Link } from "react-router";
import {
  Package,
  Plus,
  Play,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Search,
  Download,
  Eye,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { useHm } from "@/store/hm";

export default function PackingListPage() {
  const [selectedStatus, setSelectedStatus] = useState("All Statuses");
  const [selectedPackaging, setSelectedPackaging] = useState("All Packaging Types");
  const [selectedZone, setSelectedZone] = useState("All Zones");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  const hmPack = useHm((s) => s.packingTasks);
  const hmOrders = useHm((s) => s.orders);
  const [activePackingListId, setActivePackingListId] = useState("");

  const packingLists = hmPack.map((p) => {
    const o = hmOrders.find((x) => x.id === p.orderId);
    return {
      id: p.id,
      orderId: p.orderId,
      items: o?.items.length ?? 0,
      packagingType: "Box M",
      priority: "Normal",
      status: p.status === "completed" ? "Completed" : p.status === "in_progress" ? "In Progress" : "Pending",
      assignedTo: p.assignedTo || "—",
    };
  });
  const activePack = packingLists.find((p) => p.id === activePackingListId) || packingLists[0];
  const activePackOrder = activePack ? hmOrders.find((x) => x.id === activePack.orderId) : undefined;
  const items = (activePackOrder?.items ?? []).map((it, idx) => ({
    num: idx + 1,
    sku: it.sku,
    name: it.name,
    qty: it.qtyOrdered,
    packed: it.scannedAtPackQty >= it.pickedQty && it.pickedQty > 0,
  }));

  const toggleSelectAll = () => {
    if (selectedRows.length === packingLists.length) {
      setSelectedRows([]);
    } else {
      setSelectedRows(packingLists.map((p) => p.id));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedRows((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]
    );
  };

  return (
    <WarehouseManagerShell pageNumber={17} title="Packing List" currentPath="/warehouse/packing/lists">
      <div className="space-y-6">
        {/* Header matching page_17.png */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight">
              Packing List
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              View and manage packing lists for outbound orders, with item details, packaging type, and dispatch readiness.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition shadow-2xs">
              <Download className="w-3.5 h-3.5 text-gray-500" />
              <span>Export</span>
            </button>
            <button className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#087A4A] hover:bg-[#06633B] rounded-xl transition shadow-xs">
              <Plus className="w-4 h-4" />
              <span>Generate Packing List</span>
            </button>
          </div>
        </div>

        {/* 5 KPI Cards (Exact from page_17.png) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {/* Card 1: Total Packing Lists */}
          <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs flex flex-col justify-between">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
            <div className="mt-3">
              <div className="text-xs text-gray-500 font-medium">Total Packing Lists</div>
              <div className="text-2xl font-black text-gray-900 leading-none mt-1">142</div>
            </div>
            <div className="text-[11px] font-bold text-emerald-600 mt-2">
              ↑ +11.8% vs yesterday
            </div>
          </div>

          {/* Card 2: Open */}
          <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs flex flex-col justify-between">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Play className="w-4 h-4 fill-blue-600" />
            </div>
            <div className="mt-3">
              <div className="text-xs text-gray-500 font-medium">Open</div>
              <div className="text-2xl font-black text-gray-900 leading-none mt-1">58</div>
            </div>
            <div className="text-[11px] font-medium text-gray-400 mt-2">Awaiting packing</div>
          </div>

          {/* Card 3: In Progress */}
          <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs flex flex-col justify-between">
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
            <div className="mt-3">
              <div className="text-xs text-gray-500 font-medium">In Progress</div>
              <div className="text-2xl font-black text-gray-900 leading-none mt-1">36</div>
            </div>
            <div className="text-[11px] font-medium text-gray-400 mt-2">At packing benches</div>
          </div>

          {/* Card 4: Completed (Today) */}
          <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs flex flex-col justify-between">
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="mt-3">
              <div className="text-xs text-gray-500 font-medium">Completed (Today)</div>
              <div className="text-2xl font-black text-gray-900 leading-none mt-1">44</div>
            </div>
            <div className="text-[11px] font-medium text-gray-400 mt-2">Sealed cartons</div>
          </div>

          {/* Card 5: Exceptions */}
          <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs flex flex-col justify-between">
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="mt-3">
              <div className="text-xs text-gray-500 font-medium">Exceptions</div>
              <div className="text-2xl font-black text-rose-600 leading-none mt-1">4</div>
            </div>
            <div className="text-[11px] font-medium text-gray-400 mt-2">Tote discrepancy</div>
          </div>
        </div>

        {/* Filter bar */}
        <div className="bg-white rounded-2xl p-3 border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by Packing List ID, Order ID, or SKU..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-[#F8FAF9] border border-gray-200 rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[#087A4A] text-gray-800 placeholder:text-gray-400"
            />
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F8FAF9] border border-gray-200 rounded-xl font-medium text-gray-700 cursor-pointer">
              <span>All Statuses</span>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 ml-1" />
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F8FAF9] border border-gray-200 rounded-xl font-medium text-gray-700 cursor-pointer">
              <span>All Packaging Types</span>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 ml-1" />
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F8FAF9] border border-gray-200 rounded-xl font-medium text-gray-700 cursor-pointer">
              <span>All Zones</span>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 ml-1" />
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F8FAF9] border border-gray-200 rounded-xl font-medium text-gray-700 cursor-pointer">
              <span>Today</span>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 ml-1" />
            </div>
          </div>
        </div>

        {/* Master Table + Right Side Details */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Table: 7 cols */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 shadow-2xs overflow-hidden flex flex-col justify-between">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAF9] text-gray-500 font-semibold border-b border-gray-200">
                  <tr>
                    <th className="py-2.5 px-3 w-8">
                      <input
                        type="checkbox"
                        checked={selectedRows.length === packingLists.length}
                        onChange={toggleSelectAll}
                        className="rounded border-gray-300 text-[#087A4A] focus:ring-[#087A4A]"
                      />
                    </th>
                    <th className="py-2.5 px-3">Packing List ID</th>
                    <th className="py-2.5 px-3">Order ID</th>
                    <th className="py-2.5 px-3">Items</th>
                    <th className="py-2.5 px-3">Packaging Type</th>
                    <th className="py-2.5 px-3">Priority</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Assigned To</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 font-medium">
                  {packingLists.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setActivePackingListId(p.id)}
                      className={`hover:bg-gray-50/80 transition-colors cursor-pointer ${
                        activePackingListId === p.id ? "bg-emerald-50/40" : ""
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(p.id)}
                          onChange={() => toggleSelectRow(p.id)}
                          className="rounded border-gray-300 text-[#087A4A] focus:ring-[#087A4A]"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-bold text-gray-900">{p.id}</td>
                      <td className="py-2.5 px-3 text-gray-600 font-mono text-[11px]">{p.orderId}</td>
                      <td className="py-2.5 px-3 text-gray-900 font-bold">{p.items}</td>
                      <td className="py-2.5 px-3 text-gray-700">{p.packagingType}</td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          p.priority === "High"
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : p.priority === "Medium"
                            ? "bg-amber-50 text-amber-700 border border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}>
                          {p.priority}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          p.status === "In Progress"
                            ? "bg-blue-50 text-blue-700 border border-blue-200"
                            : p.status === "Pending"
                            ? "bg-amber-50 text-amber-700 border border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-gray-700">{p.assignedTo}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg transition shadow-2xs">
                          <Eye className="w-3 h-3 text-gray-500" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination footer */}
            <div className="p-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500">
              <span>Showing 1 – 10 of 142 packing lists</span>
              <div className="flex items-center gap-1">
                <button className="p-1 border border-gray-200 rounded-lg hover:bg-gray-50 text-gray-400">
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button className="w-6 h-6 rounded-lg bg-[#087A4A] text-white font-bold text-xs flex items-center justify-center">
                  1
                </button>
                <button className="w-6 h-6 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium text-xs flex items-center justify-center">
                  2
                </button>
                <button className="w-6 h-6 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium text-xs flex items-center justify-center">
                  3
                </button>
                <button className="w-6 h-6 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium text-xs flex items-center justify-center">
                  4
                </button>
                <button className="w-6 h-6 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium text-xs flex items-center justify-center">
                  5
                </button>
                <span className="text-gray-400 px-1">...</span>
                <button className="w-6 h-6 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium text-xs flex items-center justify-center">
                  15
                </button>
                <button className="p-1 border border-gray-200 rounded-lg hover:bg-gray-50 text-gray-600">
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Right Panels: 5 cols (Packing List Details + Items + Progress) */}
          <div className="lg:col-span-5 space-y-4">
            {/* Packing List Details */}
            <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-bold text-gray-900">Packing List Details</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                  In Progress
                </span>
              </div>

              <div className="grid grid-cols-2 gap-y-2 text-xs">
                <div>
                  <span className="text-gray-400 block text-[11px]">Packing List ID</span>
                  <span className="font-bold text-gray-900">{activePack?.id ?? "—"}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[11px]">Order ID</span>
                  <span className="font-bold text-gray-900 font-mono text-[11px]">{activePack?.orderId ?? "—"}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[11px]">Assigned To</span>
                  <span className="font-bold text-gray-900">{activePack?.assignedTo ?? "—"}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[11px]">Packaging Type</span>
                  <span className="font-bold text-gray-900">{activePack?.packagingType ?? "—"}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[11px]">Total Items</span>
                  <span className="font-bold text-gray-900">{activePack?.items ?? 0}</span>
                </div>
              </div>
            </div>

            {/* Items to Pack */}
            <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
              <h2 className="text-xs font-bold text-gray-900 mb-2.5">Items to Pack ({items.length})</h2>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] text-gray-400 border-b border-gray-100 font-semibold">
                    <tr>
                      <th className="pb-1.5 w-6">#</th>
                      <th className="pb-1.5">SKU</th>
                      <th className="pb-1.5">Item Name</th>
                      <th className="pb-1.5 text-center">Qty</th>
                      <th className="pb-1.5 text-right">Packed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 font-medium">
                    {items.map((it) => (
                      <tr key={it.num}>
                        <td className="py-2 text-gray-400">{it.num}</td>
                        <td className="py-2 font-mono text-[10px] text-gray-600">{it.sku}</td>
                        <td className="py-2 font-semibold text-gray-900">{it.name}</td>
                        <td className="py-2 text-center font-bold text-gray-900">{it.qty}</td>
                        <td className="py-2 text-right">
                          {it.packed ? (
                            <span className="inline-flex w-4 h-4 rounded-full bg-emerald-600 text-white items-center justify-center text-[10px]">
                              ✓
                            </span>
                          ) : (
                            <span className="inline-flex w-4 h-4 rounded-full border border-gray-300" />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Packing Progress */}
            <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-bold text-gray-900">Packing Progress</span>
                <span className="font-bold text-gray-900">3 / 6 Items (50.0%)</span>
              </div>
              <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                <div className="h-full bg-emerald-700 rounded-full" style={{ width: "50%" }} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </WarehouseManagerShell>
  );
}
