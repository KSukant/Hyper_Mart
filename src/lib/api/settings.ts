import { broadcastHmChange, useHm } from "@/store/hm";
import type { OperationalSettings } from "@/data/settings";
import type { StaffRole } from "@/lib/staff";
import { useWarehouseStore } from "@/store/warehouseStore";
import { useAdminStore } from "@/store/adminStore";
import type { ApiResult } from "./types";

export async function getOperationalSettings(): Promise<ApiResult<OperationalSettings>> {
  return { ok: true, data: useHm.getState().settings };
}

export async function updateOperationalSettings(
  actorRole: StaffRole,
  patch: Partial<OperationalSettings>
): Promise<ApiResult<OperationalSettings>> {
  if (actorRole !== "super_admin" && actorRole !== "catalogue_manager") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Admin permission required to update operational settings." } };
  }
  useHm.setState((s) => ({ settings: { ...s.settings, ...patch } }));
  broadcastHmChange();
  return { ok: true, data: useHm.getState().settings };
}

export async function resetAllActivityData(actorRole: StaffRole): Promise<ApiResult<{ resetAt: string }>> {
  if (actorRole !== "super_admin" && actorRole !== "catalogue_manager") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Admin can reset all activity data." } };
  }
  useHm.getState().resetAllActivityData(true);
  useWarehouseStore.getState().resetAllToDefault();
  useAdminStore.setState({ notifications: [] });
  return { ok: true, data: { resetAt: new Date().toISOString() }, message: "All transactional records cleared and starting stock restored." };
}
