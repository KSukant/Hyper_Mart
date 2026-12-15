import React, { useState } from 'react';
import { Link, useParams } from "react-router";
import {
  ArrowLeft,
  User,
  Phone,
  Mail,
  MapPin,
  Calendar,
  ShoppingBag,
  RotateCcw,
  ShieldCheck,
  CreditCard,
  MessageSquare,
  AlertTriangle,
  Clock,
  CheckCircle2,
  ExternalLink,
  ChevronRight,
  Award,
} from 'lucide-react';
import { useAdminStore } from '@/store/adminStore';
import { useHm } from '@/store/hm';
import { ORDER_STATUS_META } from '@/lib/orderFlow';
import { demoCustomers } from '@/data/customers';
import { formatINR } from '@/lib/format';

export default function CustomerProfilePage() {
  const params = useParams();
  const addToast = useAdminStore((s) => s.addToast);
  const customerId = (params.id as string) || 'cu-001';
  const hmOrders = useHm((s) => s.orders).filter((o) => o.customerId === customerId);
  const hmReturns = useHm((s) => s.returns).filter((r) => hmOrders.some((o) => o.id === r.orderId));
  const hmCases = useHm((s) => s.supportCases).filter((c) => c.customerId === customerId);
  const foundProfile = demoCustomers.find((c) => c.id === customerId);
  const profile = {
    id: customerId,
    name: foundProfile?.name ?? hmOrders[0]?.customerName ?? 'Customer',
    phone: foundProfile?.phone ?? hmOrders[0]?.customerPhone ?? '—',
    email: foundProfile?.email ?? 'customer@hypermart.in',
    tier: foundProfile?.isMember ? 'Member' : 'Standard',
    savedAddresses: foundProfile?.addresses ?? [],
  };
  const lifetimeSpend = hmOrders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.amounts.payable, 0);
  const avgOrder = hmOrders.length > 0 ? Math.round(lifetimeSpend / hmOrders.length) : 0;

  const [activeTab, setActiveTab] = useState<'orders' | 'addresses' | 'refunds' | 'activity'>('orders');
  const [accountStatus, setAccountStatus] = useState<'Active' | 'Suspended'>('Active');

  const handleToggleStatus = () => {
    const nextStatus = accountStatus === 'Active' ? 'Suspended' : 'Active';
    setAccountStatus(nextStatus);
    addToast({
      title: `Customer Account ${nextStatus}`,
      description: `Customer ${customerId} is now marked as ${nextStatus}.`,
      type: nextStatus === 'Suspended' ? 'warning' : 'success',
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/portal/customer-care"
            className="p-2 rounded-xl bg-white border border-[#E1E8E1] text-[#6B756F] hover:text-[#07563B] hover:bg-[#F7F7F0] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-[#6B756F]">{customerId}</span>
              <span className="text-xs text-[#E1E8E1]">•</span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                  accountStatus === 'Active'
                    ? 'bg-[#EAF5E9] text-[#07563B] border border-[#C6F04A]'
                    : 'bg-rose-50 text-[#E86B62] border border-rose-200'
                }`}
              >
                {accountStatus}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-0.5">
              {profile.name}
            </h1>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2.5">
          <Link
            to="/portal/customer-care"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E1E8E1] bg-white text-xs font-semibold text-[#202A25] hover:bg-[#F7F7F0] shadow-xs transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#07563B]" />
            Open Care Desk
          </Link>
          <button
            onClick={handleToggleStatus}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shadow-xs transition-colors ${
              accountStatus === 'Active'
                ? 'bg-white border border-[#E86B62]/30 text-[#E86B62] hover:bg-rose-50'
                : 'bg-[#EAF5E9] border border-[#C6F04A] text-[#07563B]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            {accountStatus === 'Active' ? 'Suspend Account' : 'Reactivate Account'}
          </button>
        </div>
      </div>

      {/* Profile Overview & Metrics Bar */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Customer Identity Card */}
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#07563B] text-white flex items-center justify-center font-bold text-lg">
              PS
            </div>
            <div>
              <div className="flex items-center gap-1 text-xs font-bold text-[#07563B]">
                <Award className="w-3.5 h-3.5" /> {profile.tier} Member
              </div>
              <div className="text-xs text-[#6B756F]">ID: {profile.id}</div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs pt-2 border-t border-[#E1E8E1]">
            <div className="flex items-center gap-2 text-[#202A25]">
              <Phone className="w-3.5 h-3.5 text-[#07563B]" />
              <span>+91 {profile.phone}</span>
            </div>
            <div className="flex items-center gap-2 text-[#202A25]">
              <Mail className="w-3.5 h-3.5 text-[#07563B]" />
              <span>{profile.email}</span>
            </div>
            <div className="flex items-center gap-2 text-[#202A25]">
              <MapPin className="w-3.5 h-3.5 text-[#07563B]" />
              <span>{profile.savedAddresses[0]?.city ?? 'Coimbatore'}</span>
            </div>
          </div>
        </div>

        {/* Lifetime Spend */}
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Lifetime Spend
          </span>
          <div className="text-3xl font-black text-[#07563B] mt-1">{formatINR(lifetimeSpend)}</div>
          <p className="text-xs text-[#6B756F] mt-1">Average basket size: <strong>{formatINR(avgOrder)}</strong> across {hmOrders.length} orders</p>
        </div>

        {/* Loyalty Wallet */}
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Active Support Cases
          </span>
          <div className="text-3xl font-black text-[#202A25] mt-1">{hmCases.length}</div>
          <p className="text-xs text-[#07563B] font-semibold mt-1">{hmCases.filter((c) => c.status !== 'resolved').length} open cases</p>
        </div>

        {/* Trust & Risk Score */}
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs">
          <span className="text-[11px] font-semibold text-[#6B756F] uppercase tracking-wider block">
            Returns Filed
          </span>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-2xl font-black text-[#07563B]">{hmReturns.length}</span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-[#EAF5E9] text-[#07563B]">
              Verified
            </span>
          </div>
          <p className="text-xs text-[#6B756F] mt-1">Synced live with shared store</p>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex items-center gap-2 border-b border-[#E1E8E1] pb-1">
        <button
          onClick={() => setActiveTab('orders')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'orders'
              ? 'bg-[#07563B] text-white shadow-xs'
              : 'text-[#6B756F] hover:bg-white hover:text-[#202A25]'
          }`}
        >
          Order History ({hmOrders.length})
        </button>
        <button
          onClick={() => setActiveTab('addresses')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'addresses'
              ? 'bg-[#07563B] text-white shadow-xs'
              : 'text-[#6B756F] hover:bg-white hover:text-[#202A25]'
          }`}
        >
          Saved Addresses ({profile.savedAddresses.length})
        </button>
        <button
          onClick={() => setActiveTab('refunds')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'refunds'
              ? 'bg-[#07563B] text-white shadow-xs'
              : 'text-[#6B756F] hover:bg-white hover:text-[#202A25]'
          }`}
        >
          Refunds & Claims ({hmReturns.length})
        </button>
        <button
          onClick={() => setActiveTab('activity')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'activity'
              ? 'bg-[#07563B] text-white shadow-xs'
              : 'text-[#6B756F] hover:bg-white hover:text-[#202A25]'
          }`}
        >
          Audit & Care Timeline
        </button>
      </div>

      {/* Tab Panels */}
      {activeTab === 'orders' && (
        <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs overflow-hidden">
          <div className="p-4 border-b border-[#E1E8E1] flex justify-between items-center text-xs">
            <span className="font-bold text-[#202A25]">Recent Customer Orders</span>
            <span className="text-[#6B756F]">Showing last 5 completed purchases</span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E1E8E1] bg-[#F7F7F0] text-[11px] uppercase tracking-wider text-[#6B756F]">
                <th className="py-2.5 px-4 font-semibold">Order ID</th>
                <th className="py-2.5 px-4 font-semibold">Date</th>
                <th className="py-2.5 px-4 font-semibold">Items Summary</th>
                <th className="py-2.5 px-4 font-semibold">Total (INR)</th>
                <th className="py-2.5 px-4 font-semibold">Payment</th>
                <th className="py-2.5 px-4 font-semibold">Status</th>
                <th className="py-2.5 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E1]">
              {hmOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-[#6B756F]">
                    No orders placed by this customer yet.
                  </td>
                </tr>
              ) : (
                hmOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-[#F7F7F0]/60">
                    <td className="py-3 px-4 font-bold text-[#07563B] font-mono">{o.id}</td>
                    <td className="py-3 px-4 text-[#6B756F]">
                      {new Date(o.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td className="py-3 px-4 text-[#202A25]">{o.items.map((i) => `${i.name} ×${i.qtyOrdered}`).join(', ')}</td>
                    <td className="py-3 px-4 font-bold text-[#07563B]">{formatINR(o.amounts.payable)}</td>
                    <td className="py-3 px-4 uppercase">{o.paymentMethod}</td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#EAF5E9] text-[#07563B]">
                        {ORDER_STATUS_META[o.status]?.label ?? o.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/portal/orders/${o.id}`}
                        className="text-[#07563B] hover:underline font-semibold"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'addresses' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {profile.savedAddresses.length === 0 ? (
            <p className="text-xs text-[#6B756F]">No saved addresses on file.</p>
          ) : (
            profile.savedAddresses.map((addr, idx) => (
              <div key={addr.id} className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-[#07563B] uppercase text-[11px]">{addr.label}</span>
                  {idx === 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#EAF5E9] text-[#07563B]">
                      Default
                    </span>
                  )}
                </div>
                <p className="font-bold text-sm text-[#202A25]">{addr.line1}</p>
                <p className="text-[#6B756F]">{addr.area}, {addr.city} {addr.pincode}</p>
                <p className="text-[#6B756F] pt-2 border-t border-[#E1E8E1]">Contact: +91 {addr.phone}</p>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'refunds' && (
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <span className="font-bold text-sm text-[#202A25]">Return & Refund Requests</span>
            <Link to="/portal/refund-processing" className="text-[#07563B] hover:underline font-semibold">
              Refund Operations Queue
            </Link>
          </div>
          {hmReturns.length === 0 ? (
            <p className="text-xs text-[#6B756F]">No return or refund claims for this customer yet.</p>
          ) : (
            hmReturns.map((rt) => (
              <div key={rt.id} className="p-3.5 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] flex justify-between items-center">
                <div>
                  <div className="font-bold text-[#202A25]">Return {rt.id} • Order {rt.orderId}</div>
                  <p className="text-[#6B756F] mt-0.5">{rt.reason}</p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 uppercase">
                  {rt.status.replace(/_/g, ' ')}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="p-5 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4 text-xs">
          <h3 className="font-bold text-sm text-[#202A25]">Customer Lifecycle & Care Audit</h3>
          {hmCases.length === 0 ? (
            <p className="text-xs text-[#6B756F]">No support tickets or lifecycle care notes yet.</p>
          ) : (
            <div className="space-y-3">
              {hmCases.map((c) => (
                <div key={c.id} className="flex items-start gap-3">
                  <div className="w-2.5 h-2.5 rounded-full bg-[#07563B] mt-1" />
                  <div>
                    <strong className="text-[#202A25] block">Case {c.id} · Order {c.orderId} ({c.status})</strong>
                    <span className="text-[#6B756F]">{c.messages[0]?.body ?? ''}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
