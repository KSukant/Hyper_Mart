import { broadcastHmChange, useHm } from "@/store/hm";
import type { OperationalSettings } from "@/data/settings";
import { findStaff } from "@/lib/staff";
import { useWarehouseStore } from "@/store/warehouseStore";
import { useAdminStore } from "@/store/adminStore";
import { removeSampleRecords, recordAdminSeedAudit } from "@/lib/orderFlow";
import { seedSampleOrders } from "@/lib/seed/runSampleSeed";
import type { HmActor } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function getOperationalSettings(): Promise<ApiResult<OperationalSettings>> {
  return withDataSource(
    () => ({ ok: true, data: useHm.getState().settings }),
    () => apiRequest<OperationalSettings>("GET", "/settings")
  );
}

export async function updateOperationalSettings(
  actorRole: HmActor["role"],
  patch: Partial<OperationalSettings>
): Promise<ApiResult<OperationalSettings>> {
  if (actorRole !== "super_admin" && actorRole !== "catalogue_manager") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Admin permission required to update operational settings." } };
  }
  useHm.setState((s) => ({ settings: { ...s.settings, ...patch } }));
  broadcastHmChange();
  return { ok: true, data: useHm.getState().settings };
}

export async function resetAllActivityData(
  actorRole: HmActor["role"],
  actor?: HmActor
): Promise<ApiResult<{ resetAt: string }>> {
  if (actorRole !== "super_admin" && actorRole !== "catalogue_manager") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Admin can reset all activity data." } };
  }
  useHm.getState().resetAllActivityData(true);
  useWarehouseStore.getState().resetAllToDefault();
  useAdminStore.setState({ notifications: [] });
  if (actor) {
    recordAdminSeedAudit(actor, "reset_all_activity", "Cleared all transactional records & restored master starting inventory.");
  }
  return { ok: true, data: { resetAt: new Date().toISOString() }, message: "All transactional records cleared and starting stock restored." };
}

export async function loadSampleOrders(actor: HmActor): Promise<ApiResult<{ seededKeys: string[]; skippedKeys: string[]; orderIds: string[] }>> {
  if (actor.role !== "super_admin") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can load sample orders." } };
  }
  return seedSampleOrders(actor);
}

export async function removeSampleOrders(actor: HmActor): Promise<ApiResult<{ removedOrders: number; restoredUnits: number }>> {
  if (actor.role !== "super_admin") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can remove sample orders." } };
  }
  return removeSampleRecords(actor) as ApiResult<{ removedOrders: number; restoredUnits: number }>;
}

export async function resetAndLoadSampleOrders(actor: HmActor): Promise<ApiResult<{ seededKeys: string[]; orderIds: string[] }>> {
  if (actor.role !== "super_admin") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can reset and load sample orders." } };
  }
  const adm = findStaff(actor.id);
  const resolvedActor: HmActor = adm ? { id: adm.employeeId, name: adm.name, role: adm.role } : actor;
  const r1 = await resetAllActivityData(resolvedActor.role, resolvedActor);
  if (!r1.ok) return r1 as ApiResult<{ seededKeys: string[]; orderIds: string[] }>;
  return seedSampleOrders(resolvedActor);
}
