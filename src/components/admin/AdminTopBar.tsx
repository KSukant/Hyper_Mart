import { useShallow } from "zustand/react/shallow";

import { useState, useRef, useEffect } from "react";
import { Link } from "react-router";
import {
  Search,
  Bell,
  MapPin,
  ChevronDown,
  User,
  Settings,
  Shield,
  LogOut,
  X,
  ArrowRight,
  Package,
  ShoppingBag,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import { useAdminStore, ADMIN_USERS } from "@/store/adminStore";
import { StaffUserChip } from "@/components/hub/StaffUserChip";
import { buildAdminProducts } from "@/data/catalog";
import { useHm } from "@/store/hm";
import { ORDER_STATUS_META } from "@/lib/orderFlow";
import { cn } from "@/lib/cn";

export function AdminTopBar() {
  const { currentUser, setCurrentUser, activeFacility, setActiveFacility, notifications, markNotificationAsRead, markAllNotificationsAsRead } = useAdminStore(useShallow((s) => ({ currentUser: s.currentUser, setCurrentUser: s.setCurrentUser, activeFacility: s.activeFacility, setActiveFacility: s.setActiveFacility, notifications: s.notifications, markNotificationAsRead: s.markNotificationAsRead, markAllNotificationsAsRead: s.markAllNotificationsAsRead })));
  const hmOrders = useHm((s) => s.orders);
  const hmStock = useHm((s) => s.stock);
  const catalogOverrides = useHm((s) => s.catalogOverrides);
  const adminProducts = buildAdminProducts(catalogOverrides, hmStock);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [facilityOpen, setFacilityOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const facilityRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setSearchFocused(false);
      }
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
      if (facilityRef.current && !facilityRef.current.contains(event.target as Node)) {
        setFacilityOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Filtered search results
  const filteredProducts = searchQuery.trim()
    ? adminProducts.filter(
        (p) =>
          p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.sku.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.brand.toLowerCase().includes(searchQuery.toLowerCase())
      ).slice(0, 3)
    : [];

  const filteredOrders = searchQuery.trim()
    ? hmOrders
        .filter(
          (o) =>
            o.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
            o.customerName.toLowerCase().includes(searchQuery.toLowerCase())
        )
        .slice(0, 3)
        .map((o) => ({
          id: o.id,
          orderNumber: o.id,
          customerName: o.customerName,
          stage: ORDER_STATUS_META[o.status].label,
        }))
    : [];

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-neutral-200/90 bg-white/95 px-6">
      {/* 1. Left: Global Search Engine */}
      <div ref={searchRef} className="relative w-full max-w-md">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            placeholder="Search orders, SKUs, customers or shipments... (⌘K)"
            className="h-10 w-full rounded-full border border-neutral-200 bg-neutral-50/80 pl-10 pr-9 text-xs font-medium text-neutral-900 placeholder-neutral-400 transition-all focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Live Search Results Dropdown */}
        {searchFocused && searchQuery.trim() && (
          <div className="absolute left-0 top-12 z-50 w-full rounded-2xl border border-neutral-200 bg-white p-3 shadow-2xl animate-fade-up">
            <div className="space-y-3">
              {/* Products Section */}
              {filteredProducts.length > 0 && (
                <div>
                  <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-1">
                    Products & SKUs
                  </p>
                  <div className="space-y-1">
                    {filteredProducts.map((p) => (
                      <Link
                        key={p.id}
                        to={`/admin/products/${p.id}`}
                        onClick={() => {
                          setSearchFocused(false);
                          setSearchQuery("");
                        }}
                        className="flex items-center justify-between rounded-xl p-2 hover:bg-neutral-50 text-xs transition"
                      >
                        <div className="flex items-center gap-2.5">
                          <Package className="h-4 w-4 text-emerald-700" />
                          <div>
                            <p className="font-bold text-neutral-900">{p.name}</p>
                            <p className="text-[11px] text-neutral-500">
                              SKU: {p.sku} · {p.brand}
                            </p>
                          </div>
                        </div>
                        <span className="font-semibold text-neutral-700">₹{p.price}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Orders Section */}
              {filteredOrders.length > 0 && (
                <div>
                  <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-1">
                    Orders
                  </p>
                  <div className="space-y-1">
                    {filteredOrders.map((o) => (
                      <Link
                        key={o.id}
                        to={`/admin/orders/${o.id}`}
                        onClick={() => {
                          setSearchFocused(false);
                          setSearchQuery("");
                        }}
                        className="flex items-center justify-between rounded-xl p-2 hover:bg-neutral-50 text-xs transition"
                      >
                        <div className="flex items-center gap-2.5">
                          <ShoppingBag className="h-4 w-4 text-emerald-700" />
                          <div>
                            <p className="font-bold text-neutral-900">{o.orderNumber}</p>
                            <p className="text-[11px] text-neutral-500">{o.customerName}</p>
                          </div>
                        </div>
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          {o.stage}
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {filteredProducts.length === 0 && filteredOrders.length === 0 && (
                <div className="p-4 text-center text-xs text-neutral-500">
                  No products or orders found matching &ldquo;{searchQuery}&rdquo;.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 2. Right: Operational Context & User Controls */}
      <div className="flex items-center gap-3">
        {/* Facility Selector */}
        <div ref={facilityRef} className="relative">
          <button
            type="button"
            onClick={() => setFacilityOpen(!facilityOpen)}
            className="flex items-center gap-2 rounded-xl border border-neutral-200/90 bg-neutral-50/80 px-3 py-1.5 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-100 cursor-pointer"
          >
            <MapPin className="h-3.5 w-3.5 text-emerald-700" />
            <span>{activeFacility}</span>
            <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
          </button>

          {facilityOpen && (
            <div className="absolute right-0 top-10 z-50 w-48 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl animate-fade-up">
              {(["Coimbatore DC", "Chennai FC", "All Facilities"] as const).map((fac) => (
                <button
                  key={fac}
                  onClick={() => {
                    setActiveFacility(fac);
                    setFacilityOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition cursor-pointer",
                    activeFacility === fac
                      ? "bg-emerald-50 font-bold text-emerald-800"
                      : "text-neutral-700 hover:bg-neutral-50"
                  )}
                >
                  <span>{fac}</span>
                  {activeFacility === fac && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Notifications Panel */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen(!notifOpen)}
            className="relative grid h-9 w-9 place-items-center rounded-xl border border-neutral-200/90 bg-white text-neutral-600 transition hover:bg-neutral-50 hover:text-neutral-900 cursor-pointer"
            aria-label="View system alerts"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-danger text-[9px] font-bold text-white shadow-xs">
                {unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl border border-neutral-200 bg-white p-3 shadow-2xl animate-fade-up">
              <div className="flex items-center justify-between border-b border-neutral-100 pb-2 mb-2">
                <span className="text-xs font-bold text-neutral-900">
                  Operational Alerts ({unreadCount})
                </span>
                <button
                  onClick={markAllNotificationsAsRead}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Mark all read
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto space-y-1.5">
                {notifications.map((n) => (
                  <Link
                    key={n.id}
                    to={n.href}
                    onClick={() => {
                      markNotificationAsRead(n.id);
                      setNotifOpen(false);
                    }}
                    className={cn(
                      "flex flex-col gap-1 rounded-xl p-2.5 text-xs transition cursor-pointer border",
                      n.read
                        ? "border-transparent bg-neutral-50/50 text-neutral-600"
                        : "border-emerald-100 bg-emerald-50/40 text-neutral-900 font-medium"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-neutral-900">{n.title}</span>
                      <span className="text-[10px] text-neutral-400">{n.timestamp}</span>
                    </div>
                    <p className="text-[11px] text-neutral-500 leading-snug">{n.message}</p>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Signed-in staff member (per-portal session) */}
        <StaffUserChip />
      </div>
    </header>
  );
}
