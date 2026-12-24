import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { MotionConfig, motion } from "framer-motion";
import { rehydrateAll, useAuth, useOrders } from "@/store";
import { hydrateCatalogFromApi } from "@/lib/api/catalogue";
import { isApiDataSource } from "@/lib/api/http";
import { onHmApiRefetch } from "@/store/hm";
import { syncAcrossTabs } from "@/store/persistStorage";
import { scrollToSectionId } from "@/lib/scroll";
import { Header } from "./Header";
import { MobileNav } from "./MobileNav";
import { CustomerSignInModal } from "@/components/auth/CustomerSignInModal";
import { Toaster } from "@/components/ui/primitives";
import { SubstitutionBanner } from "@/components/orders/SubstitutionBanner";

/** Restores saved cart/location/member state, then renders the page. Isolates /admin and /portal from customer storefront chrome. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useLocation().pathname;
  const isLandingOrEnterprise =
    pathname === "/" ||
    pathname?.startsWith("/admin") ||
    pathname?.startsWith("/portal") ||
    pathname?.startsWith("/delivery-partner") ||
    pathname?.startsWith("/warehouse") ||
    pathname?.startsWith("/login");
  const [ready, setReady] = useState(false);
  const firstPaint = useRef(true);
  useEffect(() => { firstPaint.current = false; }, []);

  // Restore client state
  useEffect(() => {
    rehydrateAll()
      .then(async () => {
        if (isApiDataSource()) {
          await Promise.all([
            hydrateCatalogFromApi(),
            useAuth.getState().restoreCustomerSession(),
          ]);
        }
      })
      .finally(() => setReady(true));
    if (isApiDataSource()) {
      return onHmApiRefetch(() => {
        void hydrateCatalogFromApi();
      });
    }
    // Order status changes made by staff in another tab show up here at once.
    return syncAcrossTabs([useOrders]);
  }, []);

  // Keep document.title synchronized with the deepest React 19 <title> on route changes.
  useEffect(() => {
    const syncTitle = () => {
      const titles = Array.from(document.head.querySelectorAll("title"));
      const fallback = titles.find((t) => t.hasAttribute("data-default-title"));
      const routeTitles = titles.filter((t) => !t.hasAttribute("data-default-title"));
      const active = routeTitles[routeTitles.length - 1];
      if (active?.textContent) {
        document.title = active.textContent;
        if (fallback && fallback.textContent !== active.textContent) {
          fallback.textContent = active.textContent;
        }
      } else {
        const def = "HyperMart — Fresh food, fashion, electronics and beauty";
        document.title = def;
        if (fallback) fallback.textContent = def;
      }
    };
    const raf = requestAnimationFrame(syncTitle);
    const t = setTimeout(syncTitle, 120);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [pathname]);

  // Immediate scroll-to-top on route changes when no hash target is present; smooth scroll to hash when present
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash) {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      return;
    }
    const raf = requestAnimationFrame(() => {
      scrollToSectionId(hash.slice(1));
    });
    return () => cancelAnimationFrame(raf);
  }, [pathname, ready]);

  if (isLandingOrEnterprise) {
    return (
      <MotionConfig reducedMotion="user">
        {children}
        <Toaster />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      {/* Render the page straight away (server HTML included). Persisted stores use
          skipHydration, so the first client render matches the server; saved cart,
          location etc. arrive a moment later via rehydrateAll(). Gating on `ready`
          used to hold the whole page behind a splash until JS ran, which hurt LCP. */}
      <Header />
      <SubstitutionBanner />
      <main id="main" className="min-w-0 max-w-full overflow-x-clip pb-16 lg:pb-0">
        <motion.div
          key={pathname}
          // No fade on the first paint (keeps LCP visible); fade only on client navigations.
          initial={firstPaint.current ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          className="w-full"
        >
          {children}
        </motion.div>
      </main>
      <MobileNav />
      <CustomerSignInModal />
      <Toaster />
    </MotionConfig>
  );
}
