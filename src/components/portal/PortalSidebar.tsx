import React from 'react';
import { Link, useLocation } from "react-router";
import {
  LayoutDashboard,
  Truck,
  Warehouse,
  Boxes,
  ClipboardList,
  BellRing,
  ShoppingCart,
  Headphones,
  UserCheck,
  LifeBuoy,
  FileWarning,
  RotateCcw,
  Wrench,
  AlertTriangle,
  ReceiptText,
  DollarSign,
  ArrowDownLeft,
  AlertOctagon,
  FileSpreadsheet,
  ShieldCheck,
  Users,
  Shield,
  Layers,
  Package,
  PhoneCall,
  Building2,
} from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { usePortalContextStore } from '@/store/portalContextStore';
import { useGateStaff } from '@/components/hub/StaffGate';
import { canOpen, ROLES } from '@/lib/staff';
import type { EnterprisePortal } from '@/types/security';

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeColor?: string;
  permission: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const SUPPORT_NAV_GROUPS: NavGroup[] = [
  {
    title: 'CUSTOMER CARE & DESK',
    items: [
      { id: 'support-cases', label: 'Support Cases', href: '/portal/support', icon: LifeBuoy, permission: 'support.case.read' },
      { id: 'customer-care', label: 'Customer Care Live Desk', href: '/portal/customer-care', icon: Headphones, permission: 'support.customer_care.read' },
      { id: 'customer-360', label: 'Customer 360', href: '/portal/customers/c-101', icon: UserCheck, permission: 'support.customer360.read_limited' },
    ],
  },
  {
    title: 'CASE RESOLUTIONS',
    items: [
      { id: 'complaints', label: 'Complaints', href: '/portal/complaints', icon: FileWarning, permission: 'support.complaint.read' },
      { id: 'damage-cases', label: 'Transit Damage Cases', href: '/portal/damage-cases', icon: AlertTriangle, permission: 'support.case.read' },
      { id: 'returns-desk', label: 'Returns Desk', href: '/portal/returns-desk', icon: RotateCcw, permission: 'support.return_refund.read' },
      { id: 'returns-refunds', label: 'Returns & Refund Support', href: '/portal/returns-refunds', icon: RotateCcw, permission: 'support.return_refund.read' },
      { id: 'warranty-repairs', label: 'Warranty & Repairs', href: '/portal/warranty-repair', icon: Wrench, permission: 'support.warranty.read' },
      { id: 'escalations', label: 'Support Escalations', href: '/portal/escalations', icon: AlertTriangle, permission: 'support.escalation.read' },
    ],
  },
  {
    title: 'SLA & AUDIT',
    items: [
      { id: 'support-reports', label: 'Support SLA Reports', href: '/portal/team-performance', icon: Users, permission: 'support.report.read' },
      { id: 'support-audit', label: 'Support Audit History', href: '/portal/audit-history', icon: ShieldCheck, permission: 'support.audit.read' },
    ],
  },
];

const FINANCE_NAV_GROUPS: NavGroup[] = [
  {
    title: 'TRANSACTIONS & LEDGER',
    items: [
      { id: 'payment-ledger', label: 'Payment Ledger', href: '/portal/payment-ledger', icon: ReceiptText, permission: 'finance.payment.read' },
      { id: 'refund-processing', label: 'Refund Processing', href: '/portal/refund-processing', icon: ArrowDownLeft, badge: '12', permission: 'finance.refund.read' },
    ],
  },
  {
    title: 'SETTLEMENT & AUDIT',
    items: [
      { id: 'cod-settlement', label: 'COD Settlement', href: '/portal/cod-settlement', icon: DollarSign, badge: '2 holds', badgeColor: 'bg-rose-500 text-white', permission: 'finance.cod.read' },
      { id: 'payment-exceptions', label: 'Payment Exceptions', href: '/portal/payment-exceptions', icon: AlertOctagon, badge: '9', permission: 'finance.payment_exception.read' },
      { id: 'reconciliation', label: 'Gateway Reconciliation', href: '/portal/reconciliation-reports', icon: FileSpreadsheet, permission: 'finance.reconciliation.read' },
      { id: 'bank-matching', label: 'Bank Matching Board', href: '/portal/bank-matching', icon: ReceiptText, permission: 'bank.view' },
      { id: 'b2b-approvals', label: 'B2B Approvals', href: '/portal/b2b/approvals', icon: Building2, permission: 'b2b.approve' },
    ],
  },
  {
    title: 'FINANCE GOVERNANCE',
    items: [
      { id: 'finance-audit', label: 'Finance Audit History', href: '/portal/audit-history', icon: ShieldCheck, permission: 'finance.audit.read' },
      { id: 'finance-reports', label: 'Finance Reports', href: '/portal/team-performance', icon: Users, permission: 'finance.report.read' },
    ],
  },
];

const OPERATIONS_NAV_GROUPS: NavGroup[] = [
  {
    title: 'PHONE ORDERS',
    items: [
      { id: 'phone-orders-new', label: 'New Phone Order', href: '/portal/phone-orders/new', icon: PhoneCall, permission: 'phone_orders.create' },
      { id: 'phone-orders-mine', label: 'My Phone Orders', href: '/portal/phone-orders', icon: ClipboardList, permission: 'phone_orders.view_own' },
      { id: 'phone-orders-report', label: 'Phone Orders Report', href: '/portal/phone-orders/report', icon: FileSpreadsheet, permission: 'phone_orders.reports' },
    ],
  },
  {
    title: 'OPERATIONS COMMAND',
    items: [
      { id: 'operations-dashboard', label: 'Operations Dashboard', href: '/portal', icon: LayoutDashboard, permission: 'operations.dashboard.read' },
      { id: 'orders-stream', label: 'Orders Stream', href: '/portal/orders', icon: Package, permission: 'operations.orders.read' },
      { id: 'fulfilment-control', label: 'Fulfilment Control Tower', href: '/portal/fulfilment', icon: Truck, permission: 'operations.fulfilment.read' },
      { id: 'cod-protection', label: 'COD Protection', href: '/portal/cod-protection', icon: ShieldCheck, permission: 'operations.orders.read' },
      { id: 'substitutions', label: 'Substitutions', href: '/portal/substitutions', icon: Truck, permission: 'operations.orders.read' },
      { id: 'b2b-quotes', label: 'B2B Quote Desk', href: '/portal/b2b/quotes', icon: FileSpreadsheet, permission: 'b2b.quote.price' },
    ],
  },
  {
    title: 'WAREHOUSE & INVENTORY',
    items: [
      { id: 'picking-packing', label: 'Picking & Packing Status', href: '/portal/warehouse-readiness', icon: Warehouse, permission: 'operations.warehouse_status.read' },
      { id: 'inventory', label: 'Inventory Management', href: '/portal/inventory', icon: Boxes, permission: 'operations.inventory.read' },
      { id: 'reorder-radar', label: 'Reorder Radar', href: '/portal/inventory/reorder', icon: Package, permission: 'reorder.manage' },
      { id: 'stock-alerts', label: 'Low Stock & Expiry Alerts', href: '/portal/inventory/alerts', icon: BellRing, badge: '7', badgeColor: 'bg-rose-500 text-white', permission: 'operations.low_stock.read' },
      { id: 'warehouse-exceptions', label: 'Warehouse Exceptions', href: '/portal/exceptions', icon: AlertTriangle, badge: '5 critical', badgeColor: 'bg-rose-500 text-white', permission: 'operations.exception.read' },
    ],
  },
  {
    title: 'DISPATCH & LOGISTICS',
    items: [
      { id: 'returns-movement', label: 'Returns Movement', href: '/portal/returns', icon: RotateCcw, badge: '14', permission: 'operations.return_movement.read' },
      { id: 'staff-shifts', label: 'Staff and Shifts', href: '/portal/team-performance', icon: Users, badge: '14 active', permission: 'operations.staff.read' },
      { id: 'operations-reports', label: 'Operations Reports', href: '/portal/audit-history', icon: ShieldCheck, permission: 'operations.report.read' },
    ],
  },
];

export const PortalSidebar: React.FC = () => {
  const pathname = useLocation().pathname;
  const contextPortal = usePortalContextStore((s) => s.activePortal);
  const gate = useGateStaff();
  const role = gate?.staff.role;
  const activePortal =
    gate && (gate.portal === 'support' || gate.portal === 'finance' || gate.portal === 'operations') ? gate.portal : contextPortal;

  const getNavGroups = (): NavGroup[] => {
    switch (activePortal) {
      case 'support':
        return SUPPORT_NAV_GROUPS;
      case 'finance':
        return FINANCE_NAV_GROUPS;
      case 'operations':
      default:
        return OPERATIONS_NAV_GROUPS;
    }
  };

  const getPortalTitle = () => {
    switch (activePortal) {
      case 'support':
        return { name: 'Support Portal', badge: 'SUPPORT', role: 'Support Lead' };
      case 'finance':
        return { name: 'Finance Portal', badge: 'FINANCE', role: 'Finance Manager' };
      case 'operations':
      default:
        if (role === 'order_assistant') {
          return { name: 'Phone Orders Desk', badge: 'PHONE ORDERS', role: 'Order Assistant' };
        }
        return { name: 'Operations Manager Portal', badge: 'OPERATIONS', role: 'Operations Manager' };
    }
  };

  const portalInfo = getPortalTitle();
  const navGroups = getNavGroups();

  return (
    <aside
      className="w-[310px] min-w-[310px] max-w-[310px] h-screen bg-[#053221] text-white flex flex-col justify-between select-none border-r border-[#0E4931] shadow-2xl z-40 relative flex-shrink-0"
      style={{ fontFamily: 'var(--font-inter, sans-serif)' }}
    >
      {/* Brand Header */}
      <div className="pt-6 px-6 pb-5 border-b border-[#0C412B]">
        <div className="flex items-start justify-between gap-2">
          <Logo light size="md" href={role ? ROLES[role].home : "/portal"} subtitle={portalInfo.name} />
          <span className="shrink-0 text-[9.5px] uppercase font-black tracking-wider px-1.5 py-0.5 rounded bg-[#C6F04A]/20 text-[#C6F04A] border border-[#C6F04A]/30">
            {portalInfo.badge}
          </span>
        </div>

        {/* Workspace Quick Indicator */}
        <div className="mt-4 px-3 py-2 rounded-lg bg-[#083D28] border border-[#0F4C34] flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-2 text-[#A3C4B2]">
            <Layers className="w-3.5 h-3.5 text-[#C6F04A]" />
            <span className="font-semibold text-white">Zone 04 • South DC</span>
          </div>
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        </div>
      </div>

      {/* Navigation Links Scroll Area - Filtered strictly by active portal permissions */}
      <nav className="flex-1 overflow-y-auto px-4 py-4 space-y-6 custom-scrollbar">
        {navGroups.map((group) => {
          // Filter items by session permissions
          // Only links the signed-in role may open (src/lib/staff.ts canOpen)
          const visibleItems = group.items.filter((item) => !role || canOpen(role, item.href));

          if (visibleItems.length === 0) return null;

          return (
            <div key={group.title} className="space-y-1.5">
              <div className="px-3 text-[10px] font-black tracking-wider text-[#699E83] uppercase">
                {group.title}
              </div>

              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const isActive =
                    pathname === item.href ||
                    (item.href !== '/portal' && item.href !== '/portal/phone-orders' && pathname.startsWith(item.href));
                  const Icon = item.icon;

                  return (
                    <Link
                      key={item.id + item.href}
                      to={item.href}
                      className={`group flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all duration-150 ${
                        isActive
                          ? 'bg-[#C6F04A] text-[#053221] font-bold shadow-md shadow-[#C6F04A]/10 translate-x-1'
                          : 'text-[#A8CEB8] hover:text-white hover:bg-[#0B442C]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Icon
                          className={`w-4 h-4 transition-transform group-hover:scale-110 ${
                            isActive ? 'text-[#053221]' : 'text-[#7CA891]'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </div>

                      {item.badge && (
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-tight flex-shrink-0 ${
                            isActive
                              ? 'bg-[#053221] text-[#C6F04A]'
                              : item.badgeColor || 'bg-[#0C4A30] text-[#A6CDB6]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Footer Info & Security Context */}
      <div className="p-4 border-t border-[#0C412B] bg-[#04281A]/70 text-[11px] text-[#7CA891] space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-white">
          <div className="flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-[#C6F04A]" />
            <span>Secure Enterprise Workspace</span>
          </div>
          <span className="text-[10px] text-emerald-400 font-mono">v3.4.1</span>
        </div>
        <p className="text-[10px] leading-relaxed text-[#81AB95]">
          Active Context: <strong className="text-white">{role ? ROLES[role].label : portalInfo.role}</strong>
        </p>
        <div className="flex items-center justify-between pt-1 text-[9px] text-[#5C856F] uppercase tracking-wider font-mono">
          <span>TLS 1.3 256-BIT</span>
          <span className="text-emerald-400">● PORTAL ISOLATED</span>
        </div>
      </div>
    </aside>
  );
};
