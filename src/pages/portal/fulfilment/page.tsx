import { useShallow } from "zustand/react/shallow";

import React, { useState } from 'react';
import { Link } from "react-router";
import {
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ArrowRight,
  TrendingUp,
  Warehouse,
  ShieldCheck,
  Package,
  Layers,
  MapPin,
  RefreshCw,
  SlidersHorizontal,
  ChevronRight,
  Gauge,
} from 'lucide-react';
import { useAdminStore } from '@/store/adminStore';
import { useHm } from '@/store/hm';
import { ORDER_STATUS_META } from '@/lib/orderFlow';

export default function FulfilmentControlTowerPage() {
  const { currentFacility, setFacility, addToast } = useAdminStore(useShallow((s) => ({ currentFacility: s.currentFacility, setFacility: s.setFacility, addToast: s.addToast })));
  const hmOrders = useHm((s) => s.orders);
  const [selectedHub, setSelectedHub] = useState<string>('all');
  const [isRefreshing] = useState(false);

  const visibleOrders = selectedHub === 'all' ? hmOrders : hmOrders.filter((o) => o.warehouseId === selectedHub);
  const intakeCount = visibleOrders.filter((o) => o.status === 'confirmed' || o.status === 'placed' || o.status === 'released').length;
  const pickingCount = visibleOrders.filter((o) => o.status === 'picking' || o.status === 'picked').length;
  const packedCount = visibleOrders.filter((o) => o.status === 'packing' || o.status === 'packed' || o.status === 'qc_pending' || o.status === 'qc_passed' || o.status === 'ready_for_dispatch').length;
  const outCount = visibleOrders.filter((o) => o.status === 'assigned_to_partner' || o.status === 'handed_over' || o.status === 'out_for_delivery').length;
  const deliveredCount = visibleOrders.filter((o) => o.status === 'delivered').length;
  const cbeOrders = hmOrders.filter((o) => o.warehouseId === 'wh-cbe-01').length;
  const chnOrders = hmOrders.filter((o) => o.warehouseId === 'wh-chn-01').length;

  const handleRefresh = () => {
    addToast({
      title: 'Control Tower Synced',
      description: 'Live pipeline read directly from shared store.',
      type: 'success',
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#07563B]">
            <span>Logistics Control Tower</span>
            <span>•</span>
            <span>Tamil Nadu Corridor</span>
          </div>
          <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-1">
            Fulfilment Control Tower
          </h1>
          <p className="text-xs text-[#6B756F] mt-0.5">
            End-to-end operational visibility across payment intake, wave picking, dock staging and final delivery handoffs.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRefresh}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E1E8E1] bg-white text-xs font-semibold text-[#202A25] hover:bg-[#F7F7F0] shadow-xs transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#07563B] ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh Stream
          </button>
          <Link
            to="/portal/warehouse-readiness"
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#07563B] text-xs font-bold text-white hover:bg-[#06452F] shadow-xs transition-colors"
          >
            <Warehouse className="w-3.5 h-3.5 text-[#C6F04A]" />
            Warehouse Readiness
          </Link>
        </div>
      </div>

      {/* Horizontal Pipeline Progression Flow */}
      <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#07563B]" />
            Live Pipeline Velocity ({visibleOrders.length} Orders)
          </h2>
          <span className="text-xs text-[#07563B] font-semibold">Live operational stage breakdown</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 relative">
          {/* Step 1: Paid */}
          <Link
            to="/portal/orders?stage=paid"
            className="p-4 rounded-xl bg-[#F7F7F0] hover:bg-[#EAF5E9] border border-[#E1E8E1] transition-all group"
          >
            <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
              1. Paid / Intake
            </span>
            <div className="text-2xl font-black text-[#202A25] mt-1 group-hover:text-[#07563B]">{intakeCount}</div>
            <div className="text-[11px] text-[#07563B] font-semibold mt-1">Confirmed / released</div>
          </Link>

          {/* Step 2: Picking */}
          <Link
            to="/portal/orders?stage=picking"
            className="p-4 rounded-xl bg-[#F7F7F0] hover:bg-[#EAF5E9] border border-[#E1E8E1] transition-all group"
          >
            <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
              2. Wave Picking
            </span>
            <div className="text-2xl font-black text-[#202A25] mt-1 group-hover:text-[#07563B]">{pickingCount}</div>
            <div className="text-[11px] text-[#6B756F] mt-1">Active warehouse pick</div>
          </Link>

          {/* Step 3: Packing */}
          <Link
            to="/portal/orders?stage=packed"
            className="p-4 rounded-xl bg-[#F7F7F0] hover:bg-[#EAF5E9] border border-[#E1E8E1] transition-all group"
          >
            <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
              3. Packed & Staged
            </span>
            <div className="text-2xl font-black text-[#202A25] mt-1 group-hover:text-[#07563B]">{packedCount}</div>
            <div className="text-[11px] text-[#07563B] font-semibold mt-1">Pack / QC / Dock</div>
          </Link>

          {/* Step 4: Out for delivery */}
          <Link
            to="/portal/orders?stage=out for delivery"
            className="p-4 rounded-xl bg-[#EAF5E9] border border-[#C6F04A] transition-all group"
          >
            <span className="text-[11px] font-bold text-[#07563B] uppercase tracking-wider block">
              4. Out for Delivery
            </span>
            <div className="text-2xl font-black text-[#07563B] mt-1">{outCount}</div>
            <div className="text-[11px] text-[#07563B] font-semibold mt-1">Partner transit</div>
          </Link>

          {/* Step 5: Delivered */}
          <Link
            to="/portal/orders?stage=delivered"
            className="p-4 rounded-xl bg-[#F7F7F0] hover:bg-[#EAF5E9] border border-[#E1E8E1] transition-all group"
          >
            <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
              5. Completed
            </span>
            <div className="text-2xl font-black text-[#202A25] mt-1 group-hover:text-[#07563B]">{deliveredCount}</div>
            <div className="text-[11px] text-[#07563B] font-semibold mt-1">Delivery code verified</div>
          </Link>
        </div>
      </div>

      {/* 3-Column Metrics Grid: SLA, Warehouse Breakdown & Slot Capacity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* SLA Health Card */}
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#07563B]" />
              Corridor SLA Adherence
            </h3>
            <span className="text-xs font-bold text-[#07563B] bg-[#EAF5E9] px-2 py-0.5 rounded">
              Live
            </span>
          </div>

          <div className="flex items-center gap-4 pt-2">
            <div className="text-4xl font-black text-[#07563B]">{visibleOrders.length > 0 ? Math.round((deliveredCount / visibleOrders.length) * 100) : 0}%</div>
            <div className="text-xs text-[#6B756F]">
              {deliveredCount} of {visibleOrders.length} orders delivered cleanly.
            </div>
          </div>
        </div>

        {/* Warehouse Nodes Performance */}
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
            <Warehouse className="w-4 h-4 text-[#07563B]" />
            Node Fulfilment Velocity
          </h3>

          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1]">
              <div className="flex justify-between items-center mb-1">
                <span className="font-bold text-xs text-[#202A25]">Coimbatore DC</span>
                <span className="text-xs font-black text-[#07563B]">{cbeOrders} orders</span>
              </div>
              <div className="flex justify-between text-[11px] text-[#6B756F] mt-1.5">
                <span>{cbeOrders} orders handled</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1]">
              <div className="flex justify-between items-center mb-1">
                <span className="font-bold text-xs text-[#202A25]">Chennai FC</span>
                <span className="text-xs font-black text-[#07563B]">{chnOrders} orders</span>
              </div>
              <div className="flex justify-between text-[11px] text-[#6B756F] mt-1.5">
                <span>{chnOrders} orders handled</span>
              </div>
            </div>
          </div>
        </div>

        {/* Delivery Slot Hourly Capacity */}
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-[#202A25] uppercase tracking-wider flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#07563B]" />
            Active Exceptions
          </h3>
          <p className="text-3xl font-black text-[#202A25]">{hmOrders.filter((o) => o.status === 'exception' || o.status === 'qc_failed' || o.status === 'delivery_failed').length}</p>
          <p className="text-xs text-[#6B756F]">Open fulfilment or delivery exceptions</p>
        </div>
      </div>

      {/* Recent Fulfilment Dispatch Events Table */}
      <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs overflow-hidden">
        <div className="p-4 border-b border-[#E1E8E1] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#202A25] flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#07563B]" />
              Recent Dispatch & Handoff Events
            </h3>
            <p className="text-xs text-[#6B756F] mt-0.5">
              Live updates from shared store orders and milestones.
            </p>
          </div>
          <Link
            to="/portal/orders"
            className="text-xs text-[#07563B] font-semibold hover:underline flex items-center gap-1"
          >
            All Orders <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E1E8E1] bg-[#F7F7F0] text-[11px] uppercase tracking-wider text-[#6B756F]">
                <th className="py-2.5 px-4 font-semibold">Time</th>
                <th className="py-2.5 px-4 font-semibold">Order ID</th>
                <th className="py-2.5 px-4 font-semibold">Customer / Destination</th>
                <th className="py-2.5 px-4 font-semibold">Warehouse Hub</th>
                <th className="py-2.5 px-4 font-semibold">Milestone Event</th>
                <th className="py-2.5 px-4 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E1]">
              {visibleOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-[#6B756F]">
                    No active fulfilment orders yet — orders appear here as customers place them.
                  </td>
                </tr>
              ) : (
                visibleOrders.map((o) => {
                  const last = o.statusHistory[o.statusHistory.length - 1];
                  return (
                    <tr key={o.id} className="hover:bg-[#F7F7F0]/60">
                      <td className="py-3 px-4 font-mono text-[#6B756F]">
                        {new Date(last?.at ?? o.createdAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="py-3 px-4 font-bold text-[#07563B]">
                        <Link to={`/portal/orders/${o.id}`} className="hover:underline">
                          {o.id}
                        </Link>
                      </td>
                      <td className="py-3 px-4 text-[#202A25]">{o.customerName} ({o.address.area})</td>
                      <td className="py-3 px-4 text-[#6B756F]">{o.warehouseId}</td>
                      <td className="py-3 px-4 font-medium text-[#202A25]">{last?.note || ORDER_STATUS_META[o.status]?.label}</td>
                      <td className="py-3 px-4 text-right">
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#EAF5E9] text-[#07563B]">
                          {ORDER_STATUS_META[o.status]?.label ?? o.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
