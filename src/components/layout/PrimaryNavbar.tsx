import { useState } from "react";
import { Link, useLocation } from "react-router";
import {
  Menu,
  Heart,
  Search,
  ArrowLeft,
  Home,
  Apple,
  Shirt,
  Sparkles,
  Tv,
  BadgePercent,
  Package,
} from "lucide-react";
import { Logo } from "./Logo";
import { LocationSelector } from "./LocationPanel";
import { GlobalSearch } from "./GlobalSearch";
import { AccountMenu } from "./AccountMenu";
import { CartButton } from "./MiniCartDrawer";
import { OrderOnCallBadge } from "./OrderOnCallBadge";
import { useWish } from "@/store";
import { useActiveSection } from "@/lib/active-section";
import { DOMAIN_COLOR_SETS, DOMAIN_ORDER } from "@/lib/domainThemes";
import { scrollToSectionId } from "@/lib/scroll";
import type { Department } from "@/types";
import { cn } from "@/lib/cn";

const DOMAIN_ICONS: Record<Department, typeof Apple> = {
  food: Apple,
  fashion: Shirt,
  beauty: Sparkles,
  electronics: Tv,
};

export const navigation = [
  { label: "Home", href: "/shop" },
  { label: "Food & Groceries", href: "/category/food" },
  { label: "Fashion & Apparel", href: "/category/fashion" },
  { label: "Beauty & Personal Care", href: "/category/beauty" },
  { label: "Electronics & Appliances", href: "/category/electronics" },
  { label: "Deals", href: "/deals" },
];

export function LogoLink({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return <Logo size={size} />;
}

export function NavLink({
  href,
  label,
  active,
}: {
  href: string;
  label: string;
  active: boolean;
}) {
  return (
    <Link
      to={href}
      className={cn(
        "relative py-2 text-[14px] font-bold transition",
        active ? "text-primary" : "text-ink/80 hover:text-ink"
      )}
    >
      <span>{label}</span>
      {active && (
        <span className="absolute -bottom-[16px] left-0 right-0 h-[3px] rounded-full bg-primary" />
      )}
    </Link>
  );
}

interface PrimaryNavbarProps {
  onOpenLocation: () => void;
  onOpenCart: () => void;
  onOpenMobileMenu: () => void;
}

export function PrimaryNavbar({
  onOpenLocation,
  onOpenCart,
  onOpenMobileMenu,
}: PrimaryNavbarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const pathname = useLocation().pathname;
  const wishCount = useWish((s) => s.ids.length);
  const activeId = useActiveSection((s) => s.activeId);

  const isHomePage = pathname === "/shop" || pathname === "/";
  const isDealsActive =
    (pathname === "/shop" && activeId === "deals") ||
    pathname.startsWith("/deals") ||
    pathname.startsWith("/offers");
  const isOrdersActive = pathname.startsWith("/orders");

  const activeDomainMatch = DOMAIN_ORDER.find((d) => pathname.startsWith(`/category/${d}`));
  const activeDomainPalette = activeDomainMatch ? DOMAIN_COLOR_SETS[activeDomainMatch] : null;

  const handleDealsClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (pathname === "/shop") {
      e.preventDefault();
      if (scrollToSectionId("deals", 0)) {
        history.replaceState(null, "", "#deals");
      }
    }
  };

  return (
    <div className="bg-white box-border">
      {/* Desktop Tier 1: Brand, Delivery Location, Spacious Unclipped Search & Account Utility */}
      <div className="mx-auto hidden h-[60px] max-w-[1680px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 lg:flex">
        <div className="flex items-center gap-3 xl:gap-4 shrink-0">
          <LogoLink size="md" />
          <div className="hidden xl:block h-6 w-px bg-line/70" aria-hidden="true" />
          <LocationSelector onClick={onOpenLocation} />
        </div>

        <div className="flex-1 max-w-[580px] xl:max-w-[640px] px-1">
          <GlobalSearch className="w-full" />
        </div>

        <div className="flex items-center gap-1.5 xl:gap-2.5 shrink-0">
          <OrderOnCallBadge variant="pill" className="hidden xl:inline-flex" />
          <Link
            to="/account/wishlist"
            aria-label={`Wishlist with ${wishCount} items`}
            className="relative inline-flex items-center gap-1.5 h-9 px-2.5 rounded-full text-xs font-bold text-ink/80 transition hover:bg-primary-tint hover:text-primary"
          >
            <Heart className="h-4.5 w-4.5" />
            <span className="hidden 2xl:inline">Wishlist</span>
            {wishCount > 0 && (
              <span className="grid min-h-4 min-w-4 px-1 place-items-center rounded-full bg-pink-600 text-[10px] font-extrabold text-white">
                {wishCount}
              </span>
            )}
          </Link>

          <AccountMenu />

          <CartButton onClick={onOpenCart} />
        </div>
      </div>

      {/* Desktop Tier 2: Always-Visible 4-Domain Navigation Rail, Home & Deals */}
      <nav
        aria-label="Primary Storefront Navigation"
        className="hidden lg:block border-y transition-colors duration-200"
        style={{
          backgroundColor: activeDomainPalette ? activeDomainPalette.railBg : "#F2F7EF",
          borderColor: activeDomainPalette ? activeDomainPalette.cardBorder : "#D4E8CD",
        }}
      >
        <div className="mx-auto flex h-[42px] max-w-[1680px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
            <Link
              to="/shop"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap transition shrink-0",
                isHomePage
                  ? "bg-[#0B5132] text-white shadow-2xs"
                  : "text-ink/80 hover:bg-white/80 hover:text-ink"
              )}
            >
              <Home className="h-3.5 w-3.5" />
              <span>Home</span>
            </Link>

            <span className="h-4 w-px bg-black/10 mx-0.5 shrink-0" aria-hidden="true" />

            {/* Direct Links to All 4 Domains */}
            {DOMAIN_ORDER.map((deptId) => {
              const pal = DOMAIN_COLOR_SETS[deptId];
              const Icon = DOMAIN_ICONS[deptId];
              const isActive = pathname.startsWith(`/category/${deptId}`);
              return (
                <Link
                  key={deptId}
                  to={pal.href}
                  aria-label={pal.name}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap transition shrink-0 border",
                    isActive
                      ? "shadow-xs"
                      : "border-transparent text-ink/85 hover:bg-white/90 hover:border-black/5"
                  )}
                  style={
                    isActive
                      ? {
                          backgroundColor: pal.primary,
                          borderColor: pal.primary,
                          color: "#FFFFFF",
                        }
                      : undefined
                  }
                >
                  <span
                    className="grid h-5 w-5 place-items-center rounded-md shrink-0"
                    style={
                      isActive
                        ? { backgroundColor: pal.tertiary, color: pal.tertiaryText }
                        : { backgroundColor: pal.primaryTint, color: pal.primary }
                    }
                  >
                    <Icon className="h-3 w-3" />
                  </span>
                  <span>{pal.name}</span>
                </Link>
              );
            })}
          </div>

          {/* Right: Deals & Order Tracking */}
          <div className="flex items-center gap-1.5 shrink-0 ml-2">
            <Link
              to="/deals"
              onClick={handleDealsClick}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap transition border",
                isDealsActive
                  ? "bg-[#0B5132] text-[#C5E84F] border-[#0B5132] shadow-2xs"
                  : "bg-[#ECF7BE]/90 border-[#C5E84F] text-[#0B3D26] hover:bg-[#C5E84F]"
              )}
            >
              <BadgePercent className="h-3.5 w-3.5" />
              <span>Deals</span>
            </Link>

            <Link
              to="/orders"
              className={cn(
                "hidden xl:inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold whitespace-nowrap transition",
                isOrdersActive
                  ? "bg-white text-ink shadow-2xs"
                  : "text-ink/75 hover:bg-white/80 hover:text-ink"
              )}
            >
              <Package className="h-3.5 w-3.5" />
              <span>Orders</span>
            </Link>
          </div>
        </div>
      </nav>

      {/* Mobile Navigation Header Tier 1: 56px Sticky Top Row */}
      <div className="flex h-14 items-center justify-between px-3 border-b border-line/60 lg:hidden">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-ink hover:bg-neutral-100 transition cursor-pointer"
          >
            <Menu className="h-6 w-6" />
          </button>
          <LogoLink size="sm" />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search HyperMart"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-ink hover:bg-neutral-100 transition cursor-pointer"
          >
            <Search className="h-5 w-5" />
          </button>
          <Link
            to="/account/wishlist"
            aria-label={`Wishlist with ${wishCount} items`}
            className="relative grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-ink hover:bg-neutral-100 transition"
          >
            <Heart className="h-5 w-5" />
            {wishCount > 0 && (
              <span className="absolute top-1.5 right-1.5 grid h-4 w-4 place-items-center rounded-full bg-pink-600 text-[9px] font-extrabold text-white">
                {wishCount}
              </span>
            )}
          </Link>
          <CartButton onClick={onOpenCart} />
        </div>
      </div>

      {/* Mobile Navigation Header Tier 2: Direct 1-Tap 4-Domain Horizontal Strip */}
      <nav
        aria-label="Mobile Domain Switcher"
        className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar border-b px-3 py-1.5"
        style={{
          backgroundColor: activeDomainPalette ? activeDomainPalette.railBg : "#F2F7EF",
          borderColor: activeDomainPalette ? activeDomainPalette.cardBorder : "#D4E8CD",
        }}
      >
        <Link
          to="/shop"
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap shrink-0 transition",
            isHomePage ? "bg-[#0B5132] text-white" : "bg-white/85 text-ink border border-black/10"
          )}
        >
          <Home className="h-3 w-3" />
          <span>Home</span>
        </Link>

        {DOMAIN_ORDER.map((deptId) => {
          const pal = DOMAIN_COLOR_SETS[deptId];
          const Icon = DOMAIN_ICONS[deptId];
          const isActive = pathname.startsWith(`/category/${deptId}`);
          return (
            <Link
              key={deptId}
              to={pal.href}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap shrink-0 border transition"
              style={
                isActive
                  ? {
                      backgroundColor: pal.primary,
                      borderColor: pal.primary,
                      color: "#FFFFFF",
                    }
                  : {
                      backgroundColor: "#FFFFFF",
                      borderColor: pal.cardBorder,
                      color: pal.primary,
                    }
              }
            >
              <Icon className="h-3 w-3" />
              <span>{pal.shortName}</span>
            </Link>
          );
        })}

        <Link
          to="/deals"
          onClick={handleDealsClick}
          className="inline-flex items-center gap-1 rounded-lg bg-[#ECF7BE] border border-[#C5E84F] px-2.5 py-1 text-[11px] font-extrabold text-[#0B3D26] whitespace-nowrap shrink-0"
        >
          <BadgePercent className="h-3 w-3" />
          <span>Deals</span>
        </Link>
      </nav>

      {/* Full-width Mobile Search Overlay */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-white shadow-2xl animate-fade-in"
          style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
        >
          <div className="flex h-14 items-center gap-2 px-3 border-b border-line/70 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              aria-label="Close search"
              className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-ink hover:bg-neutral-100 transition cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex-1 pr-2">
              <GlobalSearch
                autoFocus
                onClose={() => setSearchOpen(false)}
                className="w-full"
              />
            </div>
          </div>
          <div
            className="flex-1 overflow-y-auto p-4 bg-neutral-50/50"
            onClick={() => setSearchOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
