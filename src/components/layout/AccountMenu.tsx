import { useShallow } from "zustand/react/shallow";
import { Link, useNavigate } from "react-router";
import { useState, useRef, useEffect } from "react";
import {
  User,
  Package,
  Heart,
  MapPin,
  Sparkles,
  HelpCircle,
  LogOut,
  ChevronDown,
  ShieldCheck,
  Bell,
} from "lucide-react";
import { useAuth, useWish, useOrders } from "@/store";
import { useSignInModal } from "@/store/signInModal";
import { demoCustomers } from "@/data/customers";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { logoutAllCustomerDevices, logoutCustomer } from "@/lib/api/auth";
import { isApiDataSource } from "@/lib/api/http";

export function AccountMenu({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const { customerId, authCustomer, signOut } = useAuth(useShallow((s) => ({ customerId: s.customerId, authCustomer: s.customer, signOut: s.signOut })));
  const openSignInModal = useSignInModal((s) => s.openSignInModal);
  const wishCount = useWish((s) => s.ids.length);
  const localOrders = useOrders((s) => s.orders);
  const menuRef = useRef<HTMLDivElement>(null);

  const customer = authCustomer ?? demoCustomers.find((c) => c.id === customerId) ?? demoCustomers[0];
  const isSignedIn = !!customerId;

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={menuRef} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => {
          if (!isSignedIn) {
            openSignInModal();
            return;
          }
          setOpen((o) => !o);
        }}
        aria-expanded={isSignedIn ? open : false}
        aria-label={isSignedIn ? `Account menu for ${customer.name}` : "Sign in"}
        className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold text-ink/90 transition hover:bg-primary-tint hover:text-primary"
      >
        <div className="grid h-8 w-8 place-items-center rounded-full bg-primary-tint text-primary ring-1 ring-primary/20">
          <User className="h-4 w-4" />
        </div>
        <div className="hidden text-left xl:block">
          <span className="block text-[10px] font-medium text-muted uppercase tracking-wider">
            {isSignedIn ? "Hello," : "Welcome"}
          </span>
          <span className="block text-xs font-extrabold text-ink truncate max-w-[100px]">
            {isSignedIn ? customer.name.split(" ")[0] : "Sign in"}
          </span>
        </div>
        <ChevronDown className="hidden h-3 w-3 text-muted xl:block" />
      </button>

      {isSignedIn && open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-64 overflow-hidden rounded-2xl border border-line bg-white shadow-pop animate-fade-down">
            {/* Signed-In View */}
            <div className="p-3">
              {/* User Identity Header */}
              <div className="rounded-xl bg-gradient-to-br from-primary-tint to-[#F8FAFC] p-3 border border-primary/20">
                <div className="flex items-center gap-2.5">
                  <div className="grid h-10 w-10 place-items-center rounded-full bg-primary font-black text-white text-sm">
                    {customer.name[0]}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-black text-ink">{customer.name}</p>
                    <p className="truncate text-[11px] text-muted">{customer.phone}</p>
                    {customer.isMember && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[10px] font-black text-accent-text">
                        <ShieldCheck className="h-3 w-3" />
                        HyperMart Rewards Member
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Navigation Links */}
              <div className="mt-2 space-y-0.5 text-xs">
                <Link
                  to="/account"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <User className="h-4 w-4 text-primary" />
                  <span>My Profile & Preferences</span>
                </Link>

                <Link
                  to="/orders"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <span className="flex items-center gap-2.5">
                    <Package className="h-4 w-4 text-primary" />
                    <span>My Orders</span>
                  </span>
                  <span className="rounded-full bg-primary-tint px-2 py-0.5 text-[10px] font-bold text-primary">
                    {localOrders.length > 0 ? localOrders.length : 1} active
                  </span>
                </Link>

                <Link
                  to="/account/addresses"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <MapPin className="h-4 w-4 text-primary" />
                  <span>Saved Addresses</span>
                </Link>

                <Link
                  to="/account/wishlist"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <span className="flex items-center gap-2.5">
                    <Heart className="h-4 w-4 text-primary" />
                    <span>Wishlist</span>
                  </span>
                  {wishCount > 0 && (
                    <span className="rounded-full bg-pink-100 px-2 py-0.5 text-[10px] font-bold text-pink-700">
                      {wishCount}
                    </span>
                  )}
                </Link>

                <Link
                  to="/account/notifications"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <Bell className="h-4 w-4 text-primary" />
                  <span>Notifications</span>
                </Link>

                <Link
                  to="/account/rewards"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <Sparkles className="h-4 w-4 text-accent" />
                  <span>Member Savings & Points</span>
                </Link>

                <Link
                  to="/help"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 font-semibold text-ink/80 transition hover:bg-bg hover:text-primary"
                >
                  <HelpCircle className="h-4 w-4 text-primary" />
                  <span>Help & Support</span>
                </Link>

                <div className="my-1 border-t border-line/60" />

                <Link
                  to="/admin"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-lg px-3 py-2 font-bold text-[#07563B] bg-[#EAF5E9] hover:bg-[#C6F04A]/30 transition"
                >
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-[#07563B]" />
                    <span>Operations Hub (Staff)</span>
                  </span>
                  <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#07563B] text-white">
                    Portal
                  </span>
                </Link>
              </div>

              {/* Sign Out Buttons */}
              <div className="mt-2 border-t border-line pt-2 space-y-0.5">
                <button
                  type="button"
                  onClick={async () => {
                    if (isApiDataSource()) {
                      await logoutCustomer();
                    }
                    signOut();
                    setOpen(false);
                    toast("Signed out successfully");
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign out</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (isApiDataSource()) {
                      await logoutAllCustomerDevices();
                    }
                    signOut();
                    setOpen(false);
                    toast("Signed out of all devices");
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold text-red-600/80 transition hover:bg-red-50"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign out of all devices</span>
                </button>
              </div>
            </div>
        </div>
      )}
    </div>
  );
}
