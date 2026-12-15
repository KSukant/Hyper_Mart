import { STAFF, ROLES, staffList, type StaffRole } from "@/lib/staff";
import { useStaffSession } from "@/store/staffSession";
import { useHm } from "@/store/hm";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listStaffDirectory(roleFilter?: StaffRole) {
  return withDataSource(
    () => {
      const { overrides } = useStaffSession.getState();
      const list = staffList(overrides).filter((s) => !roleFilter || s.role === roleFilter);
      return { ok: true as const, data: list };
    },
    () => apiRequest("GET", `/staff${roleFilter ? `?role=${encodeURIComponent(roleFilter)}` : ""}`)
  );
}

export function getOpenTaskCountsByStaff(): Record<string, number> {
  const s = useHm.getState();
  const counts: Record<string, number> = {};
  for (const st of STAFF) counts[st.employeeId] = 0;

  for (const t of s.pickingTasks) {
    if (t.assignedTo && t.status !== "completed") {
      counts[t.assignedTo] = (counts[t.assignedTo] ?? 0) + 1;
    }
  }
  for (const t of s.packingTasks) {
    if (t.assignedTo && t.status !== "completed") {
      counts[t.assignedTo] = (counts[t.assignedTo] ?? 0) + 1;
    }
  }
  for (const t of s.qcTasks) {
    if (t.assignedTo && t.status !== "passed") {
      counts[t.assignedTo] = (counts[t.assignedTo] ?? 0) + 1;
    }
  }
  for (const d of s.deliveryAssignments) {
    if (d.partnerId && d.status !== "delivered" && d.status !== "rejected" && d.status !== "returned_to_warehouse") {
      counts[d.partnerId] = (counts[d.partnerId] ?? 0) + 1;
    }
  }
  return counts;
}

export async function updateStaffRole(
  actorRole: StaffRole,
  employeeId: string,
  newRole: StaffRole
): Promise<ApiResult<{ employeeId: string; role: StaffRole }>> {
  if (actorRole !== "super_admin") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can change staff roles." } };
  }
  useStaffSession.getState()._setOverride(employeeId, { role: newRole });
  return { ok: true, data: { employeeId, role: newRole } };
}

export async function toggleStaffActive(
  actorId: string,
  actorRole: StaffRole,
  employeeId: string,
  active: boolean
): Promise<ApiResult<{ employeeId: string; active: boolean }>> {
  if (actorRole !== "super_admin") {
    return { ok: false, error: { code: "FORBIDDEN", message: "Only Super Admin can change account status." } };
  }
  if (employeeId === actorId && !active) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "Cannot disable your own active admin account." } };
  }
  useStaffSession.getState()._setOverride(employeeId, { active });
  return { ok: true, data: { employeeId, active } };
}

export { ROLES };
