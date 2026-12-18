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

/* ── the cache ── */

export interface AdminApiState {
  dashboard: DashboardKpis | null;
  staff: AdminStaffRow[] | null;
  audit: AdminAuditRow[] | null;
  errors: Partial<Record<AdminKey, string>>;
}

export type AdminKey = "dashboard" | "staff" | "audit";

export const useAdminApi = create<AdminApiState>(() => ({
  dashboard: null,
  staff: null,
  audit: null,
  errors: {},
}));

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

async function fetchKey(key: AdminKey): Promise<void> {
  let res;
  if (key === "dashboard") {
    res = await apiRequest<Raw>("GET", "/reports/dashboard");
    if (res.ok) useAdminApi.setState({ dashboard: mapDashboard(res.data) });
  } else if (key === "staff") {
    res = await apiRequest<{ items: AdminStaffRow[] }>("GET", "/admin/staff");
    if (res.ok) useAdminApi.setState({ staff: res.data.items });
  } else {
    const qs = new URLSearchParams({ limit: "200" });
    for (const [k, v] of Object.entries(auditFilters)) if (v) qs.set(k, v);
    res = await apiRequest<{ items: AdminAuditRow[] }>("GET", `/admin/audit-logs?${qs.toString()}`);
    if (res.ok) useAdminApi.setState({ audit: res.data.items });
  }
  useAdminApi.setState((s) => ({
    errors: { ...s.errors, [key]: res.ok ? undefined : res.error.message },
  }));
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

export function resetAdminCache(): void {
  useAdminApi.setState({ dashboard: null, staff: null, audit: null, errors: {} });
  inFlight.clear();
  mounted.clear();
  auditFilters = {};
}
