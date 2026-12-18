/**
 * Admin portal on the backend: one cached copy of each admin list, loaded on demand and refreshed when the
 * live staff stream pings. Pages read it through `useAdminResource`; nothing here computes a business value.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { apiRequest, isApiDataSource } from "./http";
import { paiseToRupees } from "./mappers";

/* ── backend shapes (only what the pages show) ── */

export interface DashboardKpis {
  totalOrders: number;
  activeOrderCount: number;
  deliveredCount: number;
  cancelledCount: number;
  netRevenue: number;
  averageOrderValue: number;
  ordersToday: number;
  revenueToday: number;
  ordersByStatus: Record<string, number>;
  ordersByDomain: Record<string, number>;
  pendingByStage: Record<string, number>;
  slaBreaches: { slotMissed: number; supportSla: number };
  lowStockCount: number;
  outOfStockCount: number;
  pendingRefundsCount: number;
  pendingAdjustmentsCount: number;
  codCashHeld: number;
}

export interface AdminStaffRow {
  employeeId: string;
  name: string;
  roleCode: string;
  portal: string;
  warehouseCode: string | null;
  active: boolean;
  totpEnabled: boolean;
  mustChangeSecret: boolean;
  lockedUntil: string | null;
  createdAt: string;
}

export interface AdminRole {
  code: string;
  label: string;
  portal: string;
  tier: number;
  description: string | null;
  grantsCount: number;
}

export interface AdminCustomerRow {
  id: string;
  customerCode: string;
  name: string;
  phone: string;
  email: string | null;
  masked: boolean;
  isMember: boolean;
  orderCount: number;
  totalSpendPaise: number;
  openCasesCount: number;
}

export interface AdminOutbox {
  counts: Record<string, number>;
  recentIssues: Array<{
    id: string;
    eventType: string;
    channel: string;
    recipientType: string;
    targetRole: string | null;
    warehouseCode: string | null;
    status: string;
    attempts: number;
    lastError: string | null;
    nextAttemptAt: string;
  }>;
  jobs: Array<{ jobName: string; status: string; lastStartedAt: string | null; lastFinishedAt: string | null; lastError: string | null }>;
}

export interface AdminAuditRow {
  auditCode: string;
  actorId: string;
  actorRole: string;
  action: string;
  entity: string;
  entityCode: string;
  beforeState: string | null;
  afterState: string | null;
  reason: string | null;
  at: string;
}

type Raw = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const rec = (v: unknown): Record<string, number> => (v && typeof v === "object" ? (v as Record<string, number>) : {});

export function mapDashboard(raw: Raw): DashboardKpis {
  const sla = (raw.slaBreaches ?? {}) as Raw;
  return {
    totalOrders: num(raw.totalOrders),
    activeOrderCount: num(raw.activeOrderCount),
    deliveredCount: num(raw.deliveredCount),
    cancelledCount: num(raw.cancelledCount),
    netRevenue: paiseToRupees(num(raw.netRevenuePaise)),
    averageOrderValue: paiseToRupees(num(raw.averageOrderValuePaise)),
    ordersToday: num(raw.ordersToday),
    revenueToday: paiseToRupees(num(raw.revenueTodayPaise)),
    ordersByStatus: rec(raw.ordersByStatus),
    ordersByDomain: rec(raw.ordersByDomain),
    pendingByStage: rec(raw.pendingByStage),
    slaBreaches: { slotMissed: num(sla.slotMissed), supportSla: num(sla.supportSla) },
    lowStockCount: num(raw.lowStockCount),
    outOfStockCount: num(raw.outOfStockCount),
    pendingRefundsCount: num(raw.pendingRefundsCount),
    pendingAdjustmentsCount: num(raw.pendingAdjustmentsCount),
    codCashHeld: paiseToRupees(num(raw.codCashHeldPaise)),
  };
}

/* ── catalogue shapes ── */

export interface AdminSkuRow {
  skuCode: string;
  variantKey: string;
  skuName: string;
  barcode: string;
  soldByWeight: boolean;
  active: boolean;
  /** Rupees (the backend sends paise). */
  price: number | null;
  mrp: number | null;
  memberPrice: number | null;
  available: number;
}

export interface AdminProductRow {
  productCode: string;
  slug: string;
  name: string;
  department: "food" | "fashion" | "beauty" | "electronics";
  categoryCode: string;
  brandCode: string;
  unit: string;
  status: "draft" | "active" | "discontinued";
  primaryImage: string | null;
  skus: AdminSkuRow[];
  available: number;
}

export interface AdminBrand {
  brandCode: string;
  name: string;
  departments: string[];
}

export interface AdminCategory {
  categoryCode: string;
  department: string;
  name: string;
  returnPolicyCode: string;
}

export interface AdminReturnPolicy {
  policyCode: string;
  label: string;
  windowDays: number;
}

export interface AdminOfferRow {
  offerCode: string;
  productCode: string;
  cityCodes: string[];
  offerType: string;
  label: string;
  discountPct: number;
  memberExtraPct: number;
  startsAt: string;
  endsAt: string;
  stackable: boolean;
  active: boolean;
}

export function mapSku(raw: Raw): AdminSkuRow {
  const p = (v: unknown) => (typeof v === "number" ? paiseToRupees(v) : null);
  return {
    skuCode: String(raw.skuCode),
    variantKey: String(raw.variantKey ?? "default"),
    skuName: String(raw.skuName ?? ""),
    barcode: String(raw.barcode ?? ""),
    soldByWeight: Boolean(raw.soldByWeight),
    active: raw.active !== false,
    price: p(raw.pricePaise),
    mrp: p(raw.mrpPaise),
    memberPrice: p(raw.memberPricePaise),
    available: num(raw.available),
  };
}

export function mapProductRow(raw: Raw): AdminProductRow {
  return {
    productCode: String(raw.productCode),
    slug: String(raw.slug),
    name: String(raw.name),
    department: raw.department as AdminProductRow["department"],
    categoryCode: String(raw.categoryCode),
    brandCode: String(raw.brandCode),
    unit: String(raw.unit ?? ""),
    status: raw.status as AdminProductRow["status"],
    primaryImage: (raw.primaryImage as string | null) ?? null,
    skus: ((raw.skus as Raw[]) ?? []).map(mapSku),
    available: num(raw.available),
  };
}

/* ── settings and locations shapes ── */

/** The backend's effective settings (money in paise exactly as stored; the form converts). */
export type AdminSettings = Record<string, unknown> & {
  deliveryRules: Record<string, unknown>;
  codRules: Record<string, unknown>;
  inventoryRules: Record<string, unknown>;
  pricingRules: Record<string, unknown>;
  returnWindowsDays: Record<string, number>;
  cancellationRules: { customerCancelStatuses: string[] };
  notificationRules: { quietHoursStartHour: number; quietHoursEndHour: number };
  "finance.require_different_approver": boolean;
};

export interface AdminWarehouse {
  code: string;
  name: string;
  cityLabel: string;
  sameDayCutoff: string;
  docks: number;
  totalAisles: number;
  active: boolean;
}

export interface AdminPincode {
  pincode: string;
  area: string;
  cityCode: string;
  warehouseCode: string | null;
  serviceable: boolean;
  distanceBand: string;
  codEligible: boolean;
  codBlockedReason: string | null;
}

export interface AdminSlot {
  slotCode: string;
  label: string;
  from: string;
  to: string;
  sameDayAllowed: boolean;
  allowedHandling: string[];
  capacityPerWarehouse: number;
  active: boolean;
}

export interface AdminHoliday {
  holidayDate: string;
  warehouseCode: string | null;
  reason: string;
}

/* ── the cache ── */

export interface AdminApiState {
  dashboard: DashboardKpis | null;
  staff: AdminStaffRow[] | null;
  audit: AdminAuditRow[] | null;
  roles: AdminRole[] | null;
  customers: AdminCustomerRow[] | null;
  outbox: AdminOutbox | null;
  products: AdminProductRow[] | null;
  brands: AdminBrand[] | null;
  categories: AdminCategory[] | null;
  returnPolicies: AdminReturnPolicy[] | null;
  offers: AdminOfferRow[] | null;
  settings: AdminSettings | null;
  warehouses: AdminWarehouse[] | null;
  pincodes: AdminPincode[] | null;
  slots: AdminSlot[] | null;
  holidays: AdminHoliday[] | null;
  errors: Partial<Record<AdminKey, string>>;
}

export type AdminKey = Exclude<keyof AdminApiState, "errors">;

const EMPTY: Omit<AdminApiState, "errors"> = {
  dashboard: null,
  staff: null,
  audit: null,
  roles: null,
  customers: null,
  outbox: null,
  products: null,
  brands: null,
  categories: null,
  returnPolicies: null,
  offers: null,
  settings: null,
  warehouses: null,
  pincodes: null,
  slots: null,
  holidays: null,
};

export const useAdminApi = create<AdminApiState>(() => ({ ...EMPTY, errors: {} }));

/** Filters for the audit log; the viewer sets them, then reloads. */
export interface AuditFilters {
  actorId?: string;
  action?: string;
  entity?: string;
  dateFrom?: string;
  dateTo?: string;
}
let auditFilters: AuditFilters = {};
export function setAuditFilters(f: AuditFilters): void {
  auditFilters = f;
}

type Loader = () => Promise<{ ok: true; apply: () => void } | { ok: false; message: string }>;

/** One GET that fills one cache key. A failure leaves the old data and records the backend's message. */
function get<T>(path: string, apply: (data: T) => void): Loader {
  return async () => {
    const res = await apiRequest<T>("GET", path);
    return res.ok ? { ok: true, apply: () => apply(res.data) } : { ok: false, message: res.error.message };
  };
}

const LOADERS: Record<AdminKey, () => Loader> = {
  dashboard: () => get<Raw>("/reports/dashboard", (d) => useAdminApi.setState({ dashboard: mapDashboard(d) })),
  staff: () => get<{ items: AdminStaffRow[] }>("/admin/staff", (d) => useAdminApi.setState({ staff: d.items })),
  audit: () => {
    const qs = new URLSearchParams({ limit: "200" });
    for (const [k, v] of Object.entries(auditFilters)) if (v) qs.set(k, v);
    return get<{ items: AdminAuditRow[] }>(`/admin/audit-logs?${qs.toString()}`, (d) => useAdminApi.setState({ audit: d.items }));
  },
  roles: () => get<{ roles: AdminRole[] }>("/admin/rbac/roles", (d) => useAdminApi.setState({ roles: d.roles })),
  customers: () =>
    get<{ items: AdminCustomerRow[] }>("/admin/customers", (d) => useAdminApi.setState({ customers: d.items })),
  outbox: () => get<AdminOutbox>("/admin/notifications/outbox", (d) => useAdminApi.setState({ outbox: d })),
  products: () =>
    get<{ items: Raw[] }>("/admin/catalogue/products", (d) => useAdminApi.setState({ products: d.items.map(mapProductRow) })),
  brands: () =>
    get<{ brands: AdminBrand[] }>("/catalogue/brands", (d) => useAdminApi.setState({ brands: d.brands })),
  categories: () =>
    get<{ categoriesByDepartment: Record<string, AdminCategory[]> }>("/catalogue/categories", (d) =>
      useAdminApi.setState({
        categories: Object.entries(d.categoriesByDepartment).flatMap(([department, list]) =>
          list.map((c) => ({ ...c, department })),
        ),
      }),
    ),
  returnPolicies: () =>
    get<{ items: AdminReturnPolicy[] }>("/admin/catalogue/return-policies", (d) => useAdminApi.setState({ returnPolicies: d.items })),
  offers: () =>
    get<{ offers: AdminOfferRow[] }>("/admin/catalogue/offers", (d) => useAdminApi.setState({ offers: d.offers })),
  settings: () =>
    get<{ settings: AdminSettings }>("/admin/settings", (d) => useAdminApi.setState({ settings: d.settings })),
  warehouses: () =>
    get<{ warehouses: AdminWarehouse[] }>("/admin/locations/warehouses", (d) => useAdminApi.setState({ warehouses: d.warehouses })),
  pincodes: () =>
    get<{ pincodes: AdminPincode[] }>("/admin/locations/pincodes", (d) => useAdminApi.setState({ pincodes: d.pincodes })),
  slots: () => get<{ slots: AdminSlot[] }>("/admin/locations/slots", (d) => useAdminApi.setState({ slots: d.slots })),
  holidays: () =>
    get<{ holidays: AdminHoliday[] }>("/admin/locations/holidays", (d) => useAdminApi.setState({ holidays: d.holidays })),
};

async function fetchKey(key: AdminKey): Promise<void> {
  const out = await LOADERS[key]()();
  if (out.ok) out.apply();
  useAdminApi.setState((s) => ({ errors: { ...s.errors, [key]: out.ok ? undefined : out.message } }));
}

const inFlight = new Map<AdminKey, Promise<void>>();
const mounted = new Map<AdminKey, number>();

export function loadAdmin(key: AdminKey): Promise<void> {
  if (!isApiDataSource()) return Promise.resolve();
  const running = inFlight.get(key);
  if (running) return running;
  const p = fetchKey(key).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/** Called when the live stream pings or the window regains focus: reload what the open pages show. */
export function refreshAdminMounted(): Promise<void> {
  return Promise.all([...mounted.keys()].map((k) => loadAdmin(k))).then(() => undefined);
}

/** Read one admin list. Loads it when the page opens and keeps it fresh while the page is open. */
export function useAdminResource<K extends AdminKey>(key: K): {
  data: AdminApiState[K];
  error: string | undefined;
  loading: boolean;
  reload: () => Promise<void>;
} {
  const data = useAdminApi((s) => s[key]);
  const error = useAdminApi((s) => s.errors[key]);
  useEffect(() => {
    if (!isApiDataSource()) return;
    mounted.set(key, (mounted.get(key) ?? 0) + 1);
    void loadAdmin(key);
    return () => {
      const n = (mounted.get(key) ?? 1) - 1;
      if (n <= 0) mounted.delete(key);
      else mounted.set(key, n);
    };
  }, [key]);
  return { data, error, loading: isApiDataSource() && data === null && !error, reload: () => loadAdmin(key) };
}

/** After a write: reload these lists now, so the page shows what the backend now holds. */
export function reloadAdmin(...keys: AdminKey[]): Promise<void> {
  return Promise.all(
    keys.map(async (k) => {
      if (!isApiDataSource()) return;
      // A fetch already running may have started before the write: let it finish, then read again.
      await inFlight.get(k)?.catch(() => undefined);
      await loadAdmin(k);
    }),
  ).then(() => undefined);
}

export function resetAdminCache(): void {
  useAdminApi.setState({ ...EMPTY, errors: {} });
  inFlight.clear();
  mounted.clear();
  auditFilters = {};
}

/** The backend's message, plus which fields it rejected when it says so. */
export function describeApiError(e: { message: string; details?: unknown }): string {
  if (Array.isArray(e.details) && e.details.length > 0) {
    const parts = e.details
      .map((d) => d as { field?: string; message?: string })
      .filter((d) => d.message)
      .map((d) => (d.field ? `${d.field.replace(/^body\./, "")}: ${d.message}` : String(d.message)));
    if (parts.length > 0) return `${e.message} ${parts.join("; ")}`;
  }
  return e.message;
}
