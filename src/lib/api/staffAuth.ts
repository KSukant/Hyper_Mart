/**
 * Staff authentication against the backend (VITE_DATA_SOURCE=api).
 * Tier 3 signs in with a PIN, tier 2 with a password, tier 1 with a password plus an
 * authenticator code. The backend decides which; the UI only passes the credential through.
 */
import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface StaffApiProfile {
  employeeId: string;
  name: string;
  roleCode: string;
  portal: string;
  warehouseCode: string | null;
  tier: number;
  totpEnabled: boolean;
  totpVerified: boolean;
  mustChangeSecret: boolean;
  /** Backend permission code -> scope. Used only to hide actions; the backend enforces them. */
  permissions: Record<string, string>;
}

export interface StaffLoginOutcome {
  profile: StaffApiProfile;
  totpRequired: boolean;
  totpSetupRequired: boolean;
}

interface BackendStaff {
  id?: string;
  employeeId: string;
  name: string;
  roleCode: string;
  portal: string;
  warehouseCode?: string | null;
  tier: number;
  totpEnabled?: boolean;
  totpVerified?: boolean;
  mustChangeSecret?: boolean;
}

function toProfile(raw: BackendStaff, permissions: Record<string, string> = {}): StaffApiProfile {
  return {
    employeeId: raw.employeeId,
    name: raw.name,
    roleCode: raw.roleCode,
    portal: raw.portal,
    warehouseCode: raw.warehouseCode ?? null,
    tier: raw.tier,
    totpEnabled: Boolean(raw.totpEnabled),
    totpVerified: raw.totpVerified !== false,
    mustChangeSecret: Boolean(raw.mustChangeSecret),
    permissions,
  };
}

export async function loginStaffApi(
  portal: string,
  employeeId: string,
  credential: string
): Promise<ApiResult<StaffLoginOutcome>> {
  const res = await apiRequest<{
    staff: BackendStaff;
    totpRequired: boolean;
    totpSetupRequired: boolean;
  }>("POST", "/auth/staff/login", { employeeId: employeeId.trim(), credential, portal });
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      profile: toProfile(res.data.staff),
      totpRequired: Boolean(res.data.totpRequired),
      totpSetupRequired: Boolean(res.data.totpSetupRequired),
    },
  };
}

/** The signed-in staff member and their permission list, or null when there is no staff session. */
export async function fetchStaffMeApi(): Promise<ApiResult<StaffApiProfile | null>> {
  const res = await apiRequest<{
    actorType?: string;
    staff?: BackendStaff;
    permissions?: Record<string, string>;
  }>("GET", "/auth/me");
  if (!res.ok) {
    if (res.error.status === 401) return { ok: true, data: null };
    return res;
  }
  if (res.data.actorType !== "staff" || !res.data.staff) return { ok: true, data: null };
  return { ok: true, data: toProfile(res.data.staff, res.data.permissions ?? {}) };
}

export async function verifyStaffTotpApi(code: string): Promise<ApiResult<{ staff: BackendStaff }>> {
  return apiRequest<{ staff: BackendStaff }>("POST", "/auth/staff/totp/verify", { code });
}

export interface TotpSetup {
  otpauthUri: string;
  qrSvg: string;
  secretKey?: string;
  secretMasked: string;
}

export async function setupStaffTotpApi(): Promise<ApiResult<TotpSetup>> {
  return apiRequest<TotpSetup>("POST", "/auth/staff/totp/setup", {});
}

export async function confirmStaffTotpApi(code: string): Promise<ApiResult<{ staff: BackendStaff }>> {
  return apiRequest<{ staff: BackendStaff }>("POST", "/auth/staff/totp/confirm", { code });
}

export async function changeStaffPasswordApi(
  currentCredential: string,
  newCredential: string
): Promise<ApiResult<{ changed: boolean; revokedOtherSessions: number }>> {
  return apiRequest<{ changed: boolean; revokedOtherSessions: number }>(
    "POST",
    "/auth/staff/password/change",
    { currentCredential, newCredential }
  );
}

export async function logoutStaffApi(): Promise<ApiResult<{ ok: boolean }>> {
  return apiRequest<{ ok: boolean }>("POST", "/auth/logout", {});
}

/** Ends this member's sessions on every device. */
export async function logoutAllStaffApi(): Promise<ApiResult<{ revokedCount: number }>> {
  return apiRequest<{ revokedCount: number }>("POST", "/auth/logout-all", {});
}
