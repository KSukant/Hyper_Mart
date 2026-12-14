import type { EnterprisePortal } from '@/types/security';


const SUPPORT_ROUTES = [
  '/portal/support',
  '/portal/customer-care',
  '/portal/customers',
  '/portal/complaints',
  '/portal/returns-refunds',
  '/portal/warranty-repair',
  '/portal/escalations',
  '/portal/team-performance',
];

const FINANCE_ROUTES = [
  '/portal/payment-ledger',
  '/portal/cod-settlement',
  '/portal/refund-processing',
  '/portal/payment-exceptions',
  '/portal/reconciliation-reports',
];

const OPERATIONS_ROUTES = [
  '/portal',
  '/portal/orders',
  '/portal/fulfilment',
  '/portal/inventory',
  '/portal/inventory/alerts',
  '/portal/inventory/ledger',
  '/portal/purchase-orders',
  '/portal/warehouse-readiness',
  '/portal/exceptions',
  '/portal/returns',
];

/** Pages every enterprise portal opens in its own context (one page, no copies). */
export const SHARED_PORTAL_ROUTES = ['/portal/audit-history'];

export function isSharedPortalRoute(pathname: string): boolean {
  return SHARED_PORTAL_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

export function resolveRoutePortal(pathname: string): EnterprisePortal {
  if (SUPPORT_ROUTES.some((r) => pathname === r || (r !== '/portal' && pathname.startsWith(r)))) {
    return 'support';
  }
  if (FINANCE_ROUTES.some((r) => pathname === r || pathname.startsWith(r))) {
    return 'finance';
  }
  return 'operations';
}
