import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import {
  createBrowserRouter,
  isRouteErrorResponse,
  Navigate,
  Outlet,
  useParams,
  useRouteError,
  useSearchParams,
} from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { GateLoading } from "@/components/hub/GateLoading";
import { isStaffPortal } from "@/lib/staff";
import NotFound from "@/pages/not-found";

const AdminLayout = lazy(() => import("@/pages/admin/layout"));
const PortalLayout = lazy(() => import("@/pages/portal/layout"));
const DeliveryPartnerLayout = lazy(() => import("@/pages/delivery-partner/layout"));
const WarehouseLayout = lazy(() => import("@/pages/warehouse/layout"));

const PageFallback = () => <div className="min-h-[40vh] w-full animate-pulse bg-bg/40" />;

function lazyRoute(
  loader: () => Promise<{ default: ComponentType<Record<string, never>> }>,
  fallback?: ReactNode
) {
  const LazyComponent = lazy(loader);
  return (
    <Suspense fallback={fallback ?? <PageFallback />}>
      <LazyComponent />
    </Suspense>
  );
}

function AdminLoginRedirect() {
  const [searchParams] = useSearchParams();
  const portal = searchParams.get("portal");
  const next = searchParams.get("next");
  const target = portal && isStaffPortal(portal) ? portal : "admin";
  return <Navigate to={`/login/${target}${next ? `?next=${encodeURIComponent(next)}` : ""}`} replace />;
}

function ParamRedirect({ base }: { base: string }) {
  const { id = "" } = useParams<{ id: string }>();
  return <Navigate to={`${base}/${id}`} replace />;
}

function RootLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

function RouteErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <AppShell>
        <NotFound />
      </AppShell>
    );
  }
  const message = error instanceof Error ? error.message : "Something went wrong while loading this page.";
  return (
    <AppShell>
      <div className="mx-auto my-12 max-w-lg rounded-3xl border border-line bg-white p-8 text-center shadow-card">
        <h1 className="text-2xl font-extrabold text-ink">Unable to open this page</h1>
        <p className="mt-2 text-sm text-muted">{message}</p>
        <div className="mt-6 flex justify-center gap-3">
          <a
            href="/"
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark"
          >
            Go to Home
          </a>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl border border-line px-5 py-2.5 text-sm font-bold text-ink hover:bg-bg"
          >
            Reload
          </button>
        </div>
      </div>
    </AppShell>
  );
}

export const router = createBrowserRouter([
  { path: "/track/:token", element: lazyRoute(() => import("@/pages/track/[token]/page")) },
  { path: "/pay/:token", element: lazyRoute(() => import("@/pages/pay/[token]/page")) },
  {
    element: <RootLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      // Customer Storefront & Landing
      { path: "/", element: lazyRoute(() => import("@/pages/page")) },
      { path: "/shop", element: lazyRoute(() => import("@/pages/shop/page")) },
      { path: "/category", element: <Navigate to="/category/food" replace /> },
      { path: "/category/:department", element: lazyRoute(() => import("@/pages/category/[department]/page")) },
      { path: "/category/fashion/clearance", element: lazyRoute(() => import("@/pages/fashion/clearance/page")) },
      { path: "/fashion/clearance", element: lazyRoute(() => import("@/pages/fashion/clearance/page")) },
      { path: "/deals", element: lazyRoute(() => import("@/pages/deals/page")) },
      { path: "/new-arrivals", element: lazyRoute(() => import("@/pages/new-arrivals/page")) },
      { path: "/offers", element: lazyRoute(() => import("@/pages/offers/page")) },
      { path: "/search", element: lazyRoute(() => import("@/pages/search/page")) },
      { path: "/product/:slug", element: lazyRoute(() => import("@/pages/product/[slug]/page")) },
      { path: "/cart", element: lazyRoute(() => import("@/pages/cart/page")) },
      { path: "/checkout", element: lazyRoute(() => import("@/pages/checkout/page")) },
      { path: "/checkout/:code", element: lazyRoute(() => import("@/pages/checkout/[code]/page")) },
      { path: "/checkout/confirmation/:orderCode", element: lazyRoute(() => import("@/pages/checkout/confirmation/[orderCode]/page")) },
      { path: "/orders", element: lazyRoute(() => import("@/pages/orders/page")) },
      { path: "/orders/:id", element: lazyRoute(() => import("@/pages/orders/[id]/page")) },
      { path: "/orders/:id/confirmed", element: lazyRoute(() => import("@/pages/orders/[id]/confirmed/page")) },
      { path: "/account", element: lazyRoute(() => import("@/pages/account/page")) },
      { path: "/account/me", element: lazyRoute(() => import("@/pages/account/me/page")) },
      { path: "/account/routine", element: lazyRoute(() => import("@/pages/account/routine/page")) },
      { path: "/account/beauty-routine", element: <Navigate to="/account/routine" replace /> },
      { path: "/beauty/mirror", element: lazyRoute(() => import("@/pages/beauty/mirror/page")) },
      { path: "/v/:code", element: lazyRoute(() => import("@/pages/verify/[code]/page")) },
      { path: "/account/wishlist", element: lazyRoute(() => import("@/pages/account/wishlist/page")) },
      { path: "/account/subscriptions", element: lazyRoute(() => import("@/pages/account/subscriptions/page")) },
      { path: "/account/devices", element: lazyRoute(() => import("@/pages/account/devices/page")) },
      { path: "/account/business", element: lazyRoute(() => import("@/pages/account/business/page")) },
      { path: "/feedback", element: lazyRoute(() => import("@/pages/feedback/page")) },
      { path: "/pass/:token", element: lazyRoute(() => import("@/pages/pass/[token]/page")) },
      { path: "/account/:slug", element: lazyRoute(() => import("@/pages/account/[slug]/page")) },
      { path: "/bulk", element: lazyRoute(() => import("@/pages/bulk/page")) },
      { path: "/help", element: lazyRoute(() => import("@/pages/help/page")) },
      { path: "/help/complaint", element: lazyRoute(() => import("@/pages/help/complaint/page")) },
      { path: "/help/complaints", element: lazyRoute(() => import("@/pages/help/complaints/page")) },
      { path: "/help/*", element: lazyRoute(() => import("@/pages/help/[...slug]/page")) },
      { path: "/legal/*", element: lazyRoute(() => import("@/pages/legal/[...slug]/page")) },
      { path: "/terms", element: lazyRoute(() => import("@/pages/legal/[...slug]/page")) },
      { path: "/privacy", element: lazyRoute(() => import("@/pages/legal/[...slug]/page")) },
      { path: "/refund-policy", element: lazyRoute(() => import("@/pages/legal/[...slug]/page")) },
      { path: "/shipping-policy", element: lazyRoute(() => import("@/pages/legal/[...slug]/page")) },
      { path: "/support/installations", element: lazyRoute(() => import("@/pages/support/installations/page")) },
      { path: "/services", element: lazyRoute(() => import("@/pages/services/page")) },
      { path: "/services/refurbished", element: lazyRoute(() => import("@/pages/services/refurbished/page")) },
      { path: "/services/*", element: lazyRoute(() => import("@/pages/services/[...slug]/page")) },
      { path: "/food/home-made", element: lazyRoute(() => import("@/pages/food/home-made/page")) },
      { path: "/makers/:slug", element: lazyRoute(() => import("@/pages/makers/[slug]/page")) },

      // Unified Staff Authentication
      { path: "/staff-activate", element: lazyRoute(() => import("@/pages/staff-activate/page"), <GateLoading />) },
      { path: "/login", element: lazyRoute(() => import("@/pages/login/page"), <GateLoading />) },
      { path: "/login/:portal", element: lazyRoute(() => import("@/pages/login/[portal]/page"), <GateLoading />) },

      // Legacy Redirect Routes (evaluated before StaffGate layouts, matching Next.js redirect pages)
      { path: "/admin/login", element: <AdminLoginRedirect /> },
      { path: "/admin/customer-care", element: <Navigate to="/portal/customer-care" replace /> },
      { path: "/admin/customers/:id", element: <ParamRedirect base="/portal/customers" /> },
      { path: "/admin/exceptions", element: <Navigate to="/portal/exceptions" replace /> },
      { path: "/admin/fulfilment", element: <Navigate to="/portal/fulfilment" replace /> },
      { path: "/admin/inventory", element: <Navigate to="/portal/inventory" replace /> },
      { path: "/admin/inventory/alerts", element: <Navigate to="/portal/inventory/alerts" replace /> },
      { path: "/admin/inventory/ledger", element: <Navigate to="/portal/inventory/ledger" replace /> },
      { path: "/admin/orders", element: <Navigate to="/portal/orders" replace /> },
      { path: "/admin/orders/:id", element: <ParamRedirect base="/portal/orders" /> },
      { path: "/admin/payments", element: <Navigate to="/portal/payment-ledger" replace /> },
      { path: "/admin/purchase-orders", element: <Navigate to="/portal/purchase-orders" replace /> },
      { path: "/admin/refunds", element: <Navigate to="/portal/refund-processing" replace /> },
      { path: "/admin/returns", element: <Navigate to="/portal/returns" replace /> },
      { path: "/admin/warehouse-readiness", element: <Navigate to="/portal/warehouse-readiness" replace /> },
      { path: "/delivery-partner", element: <Navigate to="/delivery-partner/dashboard" replace /> },
      { path: "/portal/finance/cod", element: <Navigate to="/portal/cod-settlement" replace /> },
      { path: "/portal/finance/exceptions", element: <Navigate to="/portal/payment-exceptions" replace /> },
      { path: "/portal/finance/payments", element: <Navigate to="/portal/payment-ledger" replace /> },
      { path: "/portal/finance/refunds", element: <Navigate to="/portal/refund-processing" replace /> },
      { path: "/portal/support/cases/:id", element: <Navigate to="/portal/complaints" replace /> },
      { path: "/portal/support/returns", element: <Navigate to="/portal/returns-refunds" replace /> },
      { path: "/portal/support/warranty", element: <Navigate to="/portal/warranty-repair" replace /> },
      { path: "/warehouse", element: <Navigate to="/login/warehouse" replace /> },
      { path: "/warehouse/login", element: <Navigate to="/login/warehouse" replace /> },
      { path: "/warehouse/login/*", element: <Navigate to="/login/warehouse" replace /> },

      // Admin Portal (guarded by AdminLayout)
      {
        path: "/admin",
        element: <AdminLayout />,
        children: [
          { index: true, element: lazyRoute(() => import("@/pages/admin/page")) },
          { path: "access-denied", element: lazyRoute(() => import("@/pages/admin/access-denied/page")) },
          { path: "approvals", element: lazyRoute(() => import("@/pages/admin/approvals/page")) },
          { path: "audit", element: lazyRoute(() => import("@/pages/admin/audit/page")) },
          { path: "brands", element: lazyRoute(() => import("@/pages/admin/brands/page")) },
          { path: "makers", element: lazyRoute(() => import("@/pages/admin/makers/page")) },
          { path: "catalogue", element: lazyRoute(() => import("@/pages/admin/catalogue/page")) },
          { path: "products", element: lazyRoute(() => import("@/pages/admin/products/page")) },
          { path: "products/new", element: lazyRoute(() => import("@/pages/admin/products/new/page")) },
          { path: "products/:id", element: lazyRoute(() => import("@/pages/admin/products/[id]/page")) },
          { path: "promotions", element: lazyRoute(() => import("@/pages/admin/promotions/page")) },
          { path: "use-case-rules", element: lazyRoute(() => import("@/pages/admin/use-case-rules/page")) },
          { path: "return-policies", element: lazyRoute(() => import("@/pages/admin/return-policies/page")) },
          { path: "device-models", element: lazyRoute(() => import("@/pages/admin/device-models/page")) },
          { path: "compatibility", element: lazyRoute(() => import("@/pages/admin/compatibility/page")) },
          { path: "compat-requests", element: lazyRoute(() => import("@/pages/admin/compat-requests/page")) },
          { path: "reports", element: lazyRoute(() => import("@/pages/admin/reports/page")) },
          { path: "subscriptions", element: lazyRoute(() => import("@/pages/admin/subscriptions/page")) },
          { path: "exchange", element: lazyRoute(() => import("@/pages/admin/exchange/page")) },
          { path: "settings", element: lazyRoute(() => import("@/pages/admin/settings/page")) },
          { path: "warehouse-config", element: lazyRoute(() => import("@/pages/admin/warehouse-config/page")) },
          { path: "installations-config", element: lazyRoute(() => import("@/pages/admin/installations-config/page")) },
          { path: "brand-documents", element: lazyRoute(() => import("@/pages/admin/brand-documents/page")) },
          { path: "beauty/try-on", element: lazyRoute(() => import("@/pages/admin/beauty-try-on/page")) },
          { path: "beauty/routine-coach", element: lazyRoute(() => import("@/pages/admin/beauty-routine-coach/page")) },
          { path: "customers", element: lazyRoute(() => import("@/pages/admin/customers/page")) },
          { path: "outbox", element: lazyRoute(() => import("@/pages/admin/outbox/page")) },
          { path: "locations", element: lazyRoute(() => import("@/pages/admin/locations/page")) },
          { path: "phone-orders", element: lazyRoute(() => import("@/pages/admin/phone-orders/page")) },
          { path: "users", element: lazyRoute(() => import("@/pages/admin/users/page")) },
        ],
      },

      // Support / Finance / Operations Portal (guarded by PortalLayout)
      {
        path: "/portal",
        element: <PortalLayout />,
        children: [
          { index: true, element: lazyRoute(() => import("@/pages/portal/page")) },
          { path: "audit-history", element: lazyRoute(() => import("@/pages/portal/audit-history/page")) },
          { path: "authenticity-claims", element: lazyRoute(() => import("@/pages/portal/authenticity-claims/page")) },
          { path: "b2b/approvals", element: lazyRoute(() => import("@/pages/portal/b2b/approvals/page")) },
          { path: "b2b/quotes", element: lazyRoute(() => import("@/pages/portal/b2b/quotes/page")) },
          { path: "bank-matching", element: lazyRoute(() => import("@/pages/portal/bank-matching/page")) },
          { path: "cod-settlement", element: lazyRoute(() => import("@/pages/portal/cod-settlement/page")) },
          { path: "complaints", element: lazyRoute(() => import("@/pages/portal/complaints/page")) },
          { path: "customer-care", element: lazyRoute(() => import("@/pages/portal/customer-care/page")) },
          { path: "customers/:id", element: lazyRoute(() => import("@/pages/portal/customers/[id]/page")) },
          { path: "escalations", element: lazyRoute(() => import("@/pages/portal/escalations/page")) },
          { path: "exceptions", element: lazyRoute(() => import("@/pages/portal/exceptions/page")) },
          { path: "cod-protection", element: lazyRoute(() => import("@/pages/portal/cod-protection/page")) },
          { path: "substitutions", element: lazyRoute(() => import("@/pages/portal/substitutions/page")) },
          { path: "damage-cases", element: lazyRoute(() => import("@/pages/portal/damage-cases/page")) },
          { path: "fulfilment", element: lazyRoute(() => import("@/pages/portal/fulfilment/page")) },
          { path: "heat-board", element: lazyRoute(() => import("@/pages/portal/heat-board/page")) },
          { path: "inventory", element: lazyRoute(() => import("@/pages/portal/inventory/page")) },
          { path: "inventory/alerts", element: lazyRoute(() => import("@/pages/portal/inventory/alerts/page")) },
          { path: "inventory/ledger", element: lazyRoute(() => import("@/pages/portal/inventory/ledger/page")) },
          { path: "inventory/reorder", element: lazyRoute(() => import("@/pages/portal/inventory/reorder/page")) },
          { path: "orders", element: lazyRoute(() => import("@/pages/portal/orders/page")) },
          { path: "orders/:id", element: lazyRoute(() => import("@/pages/portal/orders/[id]/page")) },
          { path: "phone-orders", element: lazyRoute(() => import("@/pages/portal/phone-orders/page")) },
          { path: "phone-orders/new", element: lazyRoute(() => import("@/pages/portal/phone-orders/new/page")) },
          { path: "phone-orders/report", element: lazyRoute(() => import("@/pages/portal/phone-orders/report/page")) },
          { path: "payment-exceptions", element: lazyRoute(() => import("@/pages/portal/payment-exceptions/page")) },
          { path: "payment-ledger", element: lazyRoute(() => import("@/pages/portal/payment-ledger/page")) },
          { path: "purchase-orders", element: lazyRoute(() => import("@/pages/portal/purchase-orders/page")) },
          { path: "reconciliation-reports", element: lazyRoute(() => import("@/pages/portal/reconciliation-reports/page")) },
          { path: "refund-processing", element: lazyRoute(() => import("@/pages/portal/refund-processing/page")) },
          { path: "returns", element: lazyRoute(() => import("@/pages/portal/returns/page")) },
          { path: "returns-refunds", element: lazyRoute(() => import("@/pages/portal/returns-refunds/page")) },
          { path: "returns-desk", element: lazyRoute(() => import("@/pages/portal/returns-desk/page")) },
          { path: "support", element: lazyRoute(() => import("@/pages/portal/support/page")) },
          { path: "team-performance", element: lazyRoute(() => import("@/pages/portal/team-performance/page")) },
          { path: "warehouse-readiness", element: lazyRoute(() => import("@/pages/portal/warehouse-readiness/page")) },
          { path: "warranty-repair", element: lazyRoute(() => import("@/pages/portal/warranty-repair/page")) },
        ],
      },

      // Delivery Partner Portal (guarded by DeliveryPartnerLayout)
      {
        path: "/delivery-partner",
        element: <DeliveryPartnerLayout />,
        children: [
          { path: "dashboard", element: lazyRoute(() => import("@/pages/delivery-partner/dashboard/page")) },
          { path: "earnings", element: lazyRoute(() => import("@/pages/delivery-partner/earnings/page")) },
          { path: "cod-collection", element: lazyRoute(() => import("@/pages/delivery-partner/cod-collection/page")) },
          { path: "exceptions", element: lazyRoute(() => import("@/pages/delivery-partner/exceptions/page")) },
          { path: "profile", element: lazyRoute(() => import("@/pages/delivery-partner/profile/page")) },
          { path: "proof-of-delivery", element: lazyRoute(() => import("@/pages/delivery-partner/proof-of-delivery/page")) },
          { path: "proof-of-delivery/:id", element: lazyRoute(() => import("@/pages/delivery-partner/proof-of-delivery/[id]/page")) },
          { path: "returns", element: lazyRoute(() => import("@/pages/delivery-partner/returns/page")) },
          { path: "return-pickups", element: lazyRoute(() => import("@/pages/delivery-partner/return-pickups/page")) },
          { path: "route-planning", element: lazyRoute(() => import("@/pages/delivery-partner/route-planning/page")) },
          { path: "tasks", element: lazyRoute(() => import("@/pages/delivery-partner/tasks/page")) },
          { path: "tasks/:id", element: lazyRoute(() => import("@/pages/delivery-partner/tasks/[id]/page")) },
        ],
      },

      // Warehouse Hub & Floor Worker App (guarded by WarehouseLayout)
      {
        path: "/warehouse",
        element: <WarehouseLayout />,
        children: [
          { path: "assignments", element: lazyRoute(() => import("@/pages/warehouse/assignments/page")) },
          { path: "capacity", element: lazyRoute(() => import("@/pages/warehouse/capacity/page")) },
          { path: "capacity/deadline-alerts", element: lazyRoute(() => import("@/pages/warehouse/capacity/deadline-alerts/page")) },
          { path: "capacity/resource-planning", element: lazyRoute(() => import("@/pages/warehouse/capacity/resource-planning/page")) },
          { path: "capacity/workload-forecast", element: lazyRoute(() => import("@/pages/warehouse/capacity/workload-forecast/page")) },
          { path: "courier", element: lazyRoute(() => import("@/pages/warehouse/courier/page")) },
          { path: "courier/dispatched", element: lazyRoute(() => import("@/pages/warehouse/courier/dispatched/page")) },
          { path: "courier/partners", element: lazyRoute(() => import("@/pages/warehouse/courier/partners/page")) },
          { path: "courier/performance", element: lazyRoute(() => import("@/pages/warehouse/courier/performance/page")) },
          { path: "courier/queue", element: lazyRoute(() => import("@/pages/warehouse/courier/queue/page")) },
          { path: "courier/reports", element: lazyRoute(() => import("@/pages/warehouse/courier/reports/page")) },
          { path: "dashboard", element: lazyRoute(() => import("@/pages/warehouse/dashboard/page")) },
          { path: "directory", element: lazyRoute(() => import("@/pages/warehouse/directory/page")) },
          { path: "exceptions", element: lazyRoute(() => import("@/pages/warehouse/exceptions/page")) },
          { path: "exceptions/open", element: lazyRoute(() => import("@/pages/warehouse/exceptions/open/page")) },
          { path: "exceptions/reports", element: lazyRoute(() => import("@/pages/warehouse/exceptions/reports/page")) },
          { path: "inventory", element: lazyRoute(() => import("@/pages/warehouse/inventory/page")) },
          { path: "inventory/adjustments", element: lazyRoute(() => import("@/pages/warehouse/inventory/adjustments/page")) },
          { path: "inventory/movements", element: lazyRoute(() => import("@/pages/warehouse/inventory/movements/page")) },
          { path: "inventory/stock-take", element: lazyRoute(() => import("@/pages/warehouse/inventory/stock-take/page")) },
          { path: "orders/:id", element: lazyRoute(() => import("@/pages/warehouse/orders/[id]/page")) },
          { path: "packing/lists", element: lazyRoute(() => import("@/pages/warehouse/packing/lists/page")) },
          { path: "packing/queue", element: lazyRoute(() => import("@/pages/warehouse/packing/queue/page")) },
          { path: "picking/lists", element: lazyRoute(() => import("@/pages/warehouse/picking/lists/page")) },
          { path: "picking/queue", element: lazyRoute(() => import("@/pages/warehouse/picking/queue/page")) },
          { path: "picking-packing", element: lazyRoute(() => import("@/pages/warehouse/picking-packing/page")) },
          { path: "picking-packing/detail", element: lazyRoute(() => import("@/pages/warehouse/picking-packing/detail/page")) },
          { path: "refurb", element: lazyRoute(() => import("@/pages/warehouse/refurb/page")) },
          { path: "quality", element: lazyRoute(() => import("@/pages/warehouse/quality/page")) },
          { path: "quality/rejected", element: lazyRoute(() => import("@/pages/warehouse/quality/rejected/page")) },
          { path: "quality/reports", element: lazyRoute(() => import("@/pages/warehouse/quality/reports/page")) },
          { path: "reports", element: lazyRoute(() => import("@/pages/warehouse/reports/page")) },
          { path: "reports/audit-logs", element: lazyRoute(() => import("@/pages/warehouse/reports/audit-logs/page")) },
          { path: "reports/operational", element: lazyRoute(() => import("@/pages/warehouse/reports/operational/page")) },
          { path: "reports/performance", element: lazyRoute(() => import("@/pages/warehouse/reports/performance/page")) },
          { path: "returns/qc", element: lazyRoute(() => import("@/pages/warehouse/returns/qc/page")) },
          { path: "returns/inspect-approve", element: lazyRoute(() => import("@/pages/warehouse/returns/inspect-approve/page")) },
          { path: "returns/refund-replacement", element: lazyRoute(() => import("@/pages/warehouse/returns/refund-replacement/page")) },
          { path: "returns/reports", element: lazyRoute(() => import("@/pages/warehouse/returns/reports/page")) },
          { path: "worker", element: lazyRoute(() => import("@/pages/warehouse/worker/page")) },
          { path: "worker/inventory-officer", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/page")) },
          { path: "worker/inventory-officer/my-day", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/my-day/page")) },
          { path: "worker/inventory-officer/receiving", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/receiving/page")) },
          { path: "worker/inventory-officer/adjustments", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/adjustments/page")) },
          { path: "worker/inventory-officer/damaged", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/damaged/page")) },
          { path: "worker/inventory-officer/lookup", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/lookup/page")) },
          { path: "worker/inventory-officer/current", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/current/page")) },
          { path: "worker/inventory-officer/issue-report", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/issue-report/page")) },
          { path: "worker/inventory-officer/issue-report-final", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/issue-report-final/page")) },
          { path: "worker/inventory-officer/scan-result", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/scan-result/page")) },
          { path: "worker/inventory-officer/tasks", element: lazyRoute(() => import("@/pages/warehouse/worker/inventory-officer/tasks/page")) },
          { path: "worker/packer", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/page")) },
          { path: "worker/packer/my-day", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/my-day/page")) },
          { path: "worker/packer/to-pack", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/to-pack/page")) },
          { path: "worker/packer/active", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/active/page")) },
          { path: "worker/packer/returned", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/returned/page")) },
          { path: "worker/packer/sent", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/sent/page")) },
          { path: "worker/packer/current", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/current/page")) },
          { path: "worker/packer/handoff", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/handoff/page")) },
          { path: "worker/packer/issue-report", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/issue-report/page")) },
          { path: "worker/packer/scan-result", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/scan-result/page")) },
          { path: "worker/packer/tasks", element: lazyRoute(() => import("@/pages/warehouse/worker/packer/tasks/page")) },
          { path: "worker/picker", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/page")) },
          { path: "worker/picker/my-day", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/my-day/page")) },
          { path: "worker/picker/new", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/new/page")) },
          { path: "worker/picker/active", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/active/page")) },
          { path: "worker/picker/shortages", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/shortages/page")) },
          { path: "worker/picker/completed", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/completed/page")) },
          { path: "worker/picker/current", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/current/page")) },
          { path: "worker/picker/handoff", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/handoff/page")) },
          { path: "worker/picker/issue-report", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/issue-report/page")) },
          { path: "worker/picker/scan-result", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/scan-result/page")) },
          { path: "worker/picker/tasks", element: lazyRoute(() => import("@/pages/warehouse/worker/picker/tasks/page")) },
          { path: "worker/quality-checker", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/page")) },
          { path: "worker/quality-checker/my-day", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/my-day/page")) },
          { path: "worker/quality-checker/queue", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/queue/page")) },
          { path: "worker/quality-checker/active", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/active/page")) },
          { path: "worker/quality-checker/failed", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/failed/page")) },
          { path: "worker/quality-checker/passed", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/passed/page")) },
          { path: "worker/quality-checker/current", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/current/page")) },
          { path: "worker/quality-checker/handoff", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/handoff/page")) },
          { path: "worker/quality-checker/issue-report", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/issue-report/page")) },
          { path: "worker/quality-checker/scan-result", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/scan-result/page")) },
          { path: "worker/quality-checker/tasks", element: lazyRoute(() => import("@/pages/warehouse/worker/quality-checker/tasks/page")) },
        ],
      },

      // Fallback 404 Route
      { path: "*", element: <NotFound /> },
    ],
  },
]);
