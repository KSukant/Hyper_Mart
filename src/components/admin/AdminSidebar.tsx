import { Link, useLocation } from "react-router";
import {
  LayoutDashboard,
  FolderKanban,
  Package,
  CheckSquare,
  Building2,
  Percent,
  BookOpen,
  BarChart3,
  Users,
  ShieldCheck,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  HelpCircle,
  ExternalLink,
  Layers,
  MapPin,
  Bell,
  Calendar,
  PhoneCall,
} from "lucide-react";
import { useGateStaff } from "@/components/hub/StaffGate";
import { StaffUserChip } from "@/components/hub/StaffUserChip";
import { canOpen } from "@/lib/staff";
import { useAdminStore } from "@/store/adminStore";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/lib/cn";

interface NavItem {
  label: string;
  href: string;
  /** Only shown when the app runs on the backend (the page has nothing to edit locally). */
  apiOnly?: boolean;
  icon: typeof LayoutDashboard;
  badge?: number;
  badgeColor?: string;
}

interface NavGroup {
  groupTitle: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupTitle: "Business Overview",
    items: [
      { label: "Dashboard", href: "/admin", icon: LayoutDashboard },
    ],
  },
  {
    groupTitle: "Catalogue Management",
    items: [
      { label: "Catalogue Overview", href: "/admin/catalogue", icon: FolderKanban },
      { label: "Products & Master SKUs", href: "/admin/products", icon: Package },
      { label: "Product Approvals", href: "/admin/approvals", icon: CheckSquare, badge: 12, badgeColor: "bg-amber-500 text-white" },
      { label: "Brands & Procurement", href: "/admin/brands", icon: Building2 },
      { label: "Makers & Artisans", href: "/admin/makers", icon: Building2 },
      { label: "Electronics Use Cases", href: "/admin/use-case-rules", icon: FolderKanban },
      { label: "Return Policies", href: "/admin/return-policies", icon: FolderKanban },
      { label: "Device Models", href: "/admin/device-models", icon: FolderKanban },
      { label: "Accessory Fit", href: "/admin/compatibility", icon: FolderKanban },
      { label: "Fit: Asked For", href: "/admin/compat-requests", icon: FolderKanban },
    ],
  },
  {
    groupTitle: "Merchandising",
    items: [
      { label: "Offers & Promotions", href: "/admin/promotions", icon: Percent },
    ],
  },
  {
    groupTitle: "Business Rules",
    items: [
      { label: "Locations & Delivery", href: "/admin/locations", icon: MapPin, apiOnly: true },
      { label: "Morning Subscriptions", href: "/admin/subscriptions", icon: Calendar, apiOnly: true },
      { label: "Phone Exchange", href: "/admin/exchange", icon: Layers, apiOnly: true },
    ],
  },
  {
    groupTitle: "Governance",
    items: [
      { label: "Users & Permissions", href: "/admin/users", icon: Users },
      { label: "Customers", href: "/admin/customers", icon: Users, apiOnly: true },
      { label: "Notification Outbox", href: "/admin/outbox", icon: Bell, apiOnly: true },
      { label: "System Audit Log", href: "/admin/audit", icon: ShieldCheck },
      { label: "System Settings", href: "/admin/settings", icon: Settings },
    ],
  },
  {
    groupTitle: "Reports",
    items: [
      { label: "Business Reports", href: "/admin/reports", icon: BarChart3 },
      { label: "Phone Orders", href: "/admin/phone-orders", icon: PhoneCall, apiOnly: true },
    ],
  },
];

export function AdminSidebar() {
  const pathname = useLocation().pathname;
  const sidebarCollapsed = useAdminStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAdminStore((s) => s.toggleSidebar);
  const gate = useGateStaff();
  const role = gate?.staff.role;
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => ((!role || canOpen(role, i.href)))) })).filter((g) => g.items.length);

  const isRouteActive = (href: string) => {
    if (href === "/admin") {
      return pathname === "/admin";
    }
    return pathname.startsWith(href);
  };

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-40 flex h-screen flex-col border-r border-[#0E4A2E] bg-[#073922] text-white transition-all duration-200 select-none shadow-xl",
        sidebarCollapsed ? "w-[76px]" : "w-[248px]"
      )}
    >
      {/* Brand Header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#0C4A2C] px-4">
        {!sidebarCollapsed ? (
          <Logo light size="sm" variant="compact" href="/admin" subtitle="Operations Hub" />
        ) : (
          <Logo light size="sm" variant="mark" href="/admin" className="mx-auto" />
        )}

        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={cn(
            "grid h-7 w-7 place-items-center rounded-md bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white cursor-pointer",
            sidebarCollapsed && "mx-auto mt-2"
          )}
        >
          {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation Links Scroll Container */}
      <div className="no-scrollbar flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {groups.map((group) => (
          <div key={group.groupTitle} className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300/60">
                {group.groupTitle}
              </p>
            )}

            {group.items.map((item) => {
              const active = isRouteActive(item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  to={item.href}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={cn(
                    "group relative flex items-center gap-3 rounded-xl px-2.5 py-2 text-xs font-semibold transition-colors duration-150 cursor-pointer",
                    active
                      ? "bg-[#C6F04A] text-[#073922] font-bold shadow-sm"
                      : "text-emerald-100/80 hover:bg-white/10 hover:text-white",
                    sidebarCollapsed && "justify-center px-0 py-2.5"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0 transition-transform duration-150",
                      active ? "text-[#073922]" : "text-emerald-300/80 group-hover:text-white",
                      !sidebarCollapsed && "group-hover:scale-105"
                    )}
                  />

                  {!sidebarCollapsed && (
                    <span className="truncate flex-1">{item.label}</span>
                  )}

                  {!sidebarCollapsed && item.badge && (
                    <span
                      className={cn(
                        "ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-xs",
                        item.badgeColor || "bg-accent text-accent-text"
                      )}
                    >
                      {item.badge}
                    </span>
                  )}

                  {sidebarCollapsed && item.badge && (
                    <span className="absolute right-1 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-[#073922]" />
                  )}
                </Link>
              );
            })}
          </div>
        ))}

        {/* Footer Support Link */}
        <div className="pt-2 border-t border-[#0C4A2C]/60">
          <Link
            to="/help"
            target="_blank"
            className={cn(
              "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-emerald-300/70 hover:bg-white/10 hover:text-white transition cursor-pointer",
              sidebarCollapsed && "justify-center px-0"
            )}
            title={sidebarCollapsed ? "Help & Documentation" : undefined}
          >
            <HelpCircle className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span>Help & Docs</span>}
          </Link>
        </div>
      </div>

      {/* Signed-in staff member */}
      <div className="shrink-0 border-t border-[#0C4A2C] bg-[#052818] p-3">
        <StaffUserChip dark compact={sidebarCollapsed} />
      </div>
    </aside>
  );
}
