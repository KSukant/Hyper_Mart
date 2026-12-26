/** Admin staff, roles, customers and outbox on the backend. Secrets are never read back or shown. */
import { apiRequest } from "./http";
import { reloadAdmin } from "./adminSync";
import type { ApiResult } from "./types";

export interface StaffSessionRow {
  id: string;
  roleCode: string;
  tier: number;
  totpVerified: boolean;
  userAgent: string | null;
  lastSeenAt: string;
  expiresAt: string;
}

export interface NewStaffInput {
  employeeId: string;
  name: string;
  roleCode: string;
  portal: string;
  warehouseCode?: string | null;
  /** Leave out to get a one-time activation link instead. */
  initialSecret?: string;
}

export async function createStaffApi(input: NewStaffInput): Promise<ApiResult<{ activationPath?: string }>> {
  const res = await apiRequest<{ activationPath?: string }>("POST", "/admin/staff", input);
  if (res.ok) await reloadAdmin("staff", "audit");
  return res;
}

export async function updateStaffApi(
  employeeId: string,
  patch: { roleCode?: string; warehouseCode?: string | null; active?: boolean },
): Promise<ApiResult<unknown>> {
  const res = await apiRequest("PATCH", `/admin/staff/${encodeURIComponent(employeeId)}`, patch);
  if (res.ok) await reloadAdmin("staff", "audit");
  return res;
}

/** The admin types the new temporary PIN/password; the backend never sends one back. */
export async function resetStaffSecretApi(employeeId: string, newSecret: string, reason: string): Promise<ApiResult<{ revokedSessions: number }>> {
  const res = await apiRequest<{ revokedSessions: number }>("POST", `/admin/staff/${encodeURIComponent(employeeId)}/reset-secret`, { newSecret, reason });
  if (res.ok) await reloadAdmin("staff", "audit");
  return res;
}

export async function resetStaffTotpApi(employeeId: string, reason: string): Promise<ApiResult<{ totpEnabled: boolean; revokedSessions: number }>> {
  const res = await apiRequest<{ totpEnabled: boolean; revokedSessions: number }>(
    "POST",
    `/admin/staff/${encodeURIComponent(employeeId)}/reset-totp`,
    { reason }
  );
  if (res.ok) await reloadAdmin("staff", "audit");
  return res;
}

export async function unlockStaffApi(employeeId: string, reason: string): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", `/admin/staff/${encodeURIComponent(employeeId)}/unlock`, { reason });
  if (res.ok) await reloadAdmin("staff", "audit");
  return res;
}

export async function listStaffSessionsApi(employeeId: string): Promise<ApiResult<StaffSessionRow[]>> {
  const res = await apiRequest<{ sessions: StaffSessionRow[] }>("GET", `/admin/staff/${encodeURIComponent(employeeId)}/sessions`);
  return res.ok ? { ok: true, data: res.data.sessions } : res;
}

export async function revokeStaffSessionsApi(employeeId: string): Promise<ApiResult<{ revokedCount: number }>> {
  const res = await apiRequest<{ revokedCount: number }>("POST", `/admin/staff/${encodeURIComponent(employeeId)}/sessions/revoke-all`);
  if (res.ok) await reloadAdmin("audit");
  return res;
}

/* ── roles and permissions ── */

export interface PermissionInfo {
  code: string;
  module: string;
  description: string | null;
  locked: boolean;
  lockedReason: string | null;
}

export interface RoleGrant {
  permission: string;
  module: string;
  scope: string;
  locked: boolean;
}

export async function fetchPermissionsApi(): Promise<ApiResult<Record<string, PermissionInfo[]>>> {
  const res = await apiRequest<{ modules: Record<string, PermissionInfo[]> }>("GET", "/admin/rbac/permissions");
  return res.ok ? { ok: true, data: res.data.modules } : res;
}

export async function fetchRoleGrantsApi(roleCode: string): Promise<ApiResult<RoleGrant[]>> {
  const res = await apiRequest<{ grants: RoleGrant[] }>("GET", `/admin/rbac/roles/${encodeURIComponent(roleCode)}`);
  return res.ok ? { ok: true, data: res.data.grants } : res;
}

/** Sends the whole desired grant list; the backend refuses anything that breaks a locked rule. */
export async function saveRoleGrantsApi(roleCode: string, grants: Array<{ permission: string; scope: string }>, reason: string): Promise<ApiResult<unknown>> {
  const res = await apiRequest("PUT", `/admin/rbac/roles/${encodeURIComponent(roleCode)}/grants`, { grants, reason });
  if (res.ok) await reloadAdmin("roles", "audit");
  return res;
}

/* ── customers and outbox ── */

export async function revealContactApi(customerId: string, reason: string): Promise<ApiResult<{ phone?: string; email?: string | null; fullName?: string }>> {
  const res = await apiRequest<{ phone?: string; email?: string | null; fullName?: string }>("POST", `/support/customers/${encodeURIComponent(customerId)}/reveal-contact`, { reason });
  if (res.ok) await reloadAdmin("audit");
  return res;
}

export async function retryOutboxApi(id: string): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", `/admin/notifications/outbox/${encodeURIComponent(id)}/retry`);
  if (res.ok) await reloadAdmin("outbox", "audit");
  return res;
}
