import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface CustomerProfile {
  id: string;
  customerCode: string;
  name: string;
  phone: string | null;
  email?: string | null;
  emailVerified?: boolean;
  isMember: boolean;
  memberSince?: string | null;
  otpVerified?: boolean;
  profileCompleted?: boolean;
  termsAcceptedVersion?: string | null;
  termsAcceptedAt?: string | null;
}

interface BackendCustomerPayload {
  id?: string;
  customerCode: string;
  fullName?: string;
  name?: string;
  phone?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  isMember?: boolean;
  memberSince?: string | null;
  otpVerified?: boolean;
  profileCompleted?: boolean;
  termsAcceptedVersion?: string | null;
  termsAcceptedAt?: string | null;
}

function mapCustomer(raw: BackendCustomerPayload): CustomerProfile {
  const code = raw.customerCode;
  return {
    id: code,
    customerCode: code,
    name: raw.fullName ?? raw.name ?? "Customer",
    phone: raw.phone ?? null,
    email: raw.email ?? null,
    emailVerified: raw.emailVerified,
    isMember: Boolean(raw.isMember),
    memberSince: raw.memberSince ?? null,
    otpVerified: raw.otpVerified,
    profileCompleted: raw.profileCompleted ?? true,
    termsAcceptedVersion: raw.termsAcceptedVersion ?? null,
    termsAcceptedAt: raw.termsAcceptedAt ?? null,
  };
}

export async function sendCustomerOtp(
  phone: string
): Promise<ApiResult<{ sent: boolean; maskedPhone: string }>> {
  return apiRequest<{ sent: boolean; maskedPhone: string }>(
    "POST",
    "/auth/customer/otp/send",
    { phone }
  );
}

export async function verifyCustomerOtp(
  phone: string,
  code: string
): Promise<ApiResult<CustomerProfile>> {
  const res = await apiRequest<{ customer: BackendCustomerPayload }>(
    "POST",
    "/auth/customer/otp/verify",
    { phone, code }
  );
  if (!res.ok) return res;
  return { ok: true, data: mapCustomer(res.data.customer) };
}

export async function sendCustomerEmailOtp(
  email: string
): Promise<ApiResult<{ sent: boolean; expiresInSec: number; message: string }>> {
  return apiRequest<{ sent: boolean; expiresInSec: number; message: string }>(
    "POST",
    "/auth/customer/email-otp/send",
    { email }
  );
}

export async function verifyCustomerEmailOtp(
  email: string,
  code: string
): Promise<ApiResult<CustomerProfile>> {
  const res = await apiRequest<{ customer: BackendCustomerPayload }>(
    "POST",
    "/auth/customer/email-otp/verify",
    { email, code }
  );
  if (!res.ok) return res;
  return { ok: true, data: mapCustomer(res.data.customer) };
}

export async function fetchCurrentCustomer(): Promise<ApiResult<CustomerProfile | null>> {
  const res = await apiRequest<{
    actorType?: string;
    customer?: BackendCustomerPayload;
    user?: BackendCustomerPayload;
  }>("GET", "/auth/me");
  if (!res.ok) {
    if (res.error.status === 401) {
      return { ok: true, data: null };
    }
    return res;
  }
  const cust = res.data.customer ?? res.data.user;
  if (res.data.actorType !== "customer" || !cust?.customerCode) {
    return { ok: true, data: null };
  }
  return { ok: true, data: mapCustomer(cust) };
}

export async function logoutCustomer(): Promise<ApiResult<{ ok: boolean }>> {
  return apiRequest<{ ok: boolean }>("POST", "/auth/logout", {});
}

export async function logoutAllCustomerDevices(): Promise<ApiResult<{ revokedCount: number }>> {
  return apiRequest<{ revokedCount: number }>("POST", "/auth/logout-all", {});
}

export async function updateCustomerProfileApi(input: {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  acceptTerms?: boolean;
}): Promise<ApiResult<CustomerProfile>> {
  const res = await apiRequest<BackendCustomerPayload>("PATCH", "/customer/profile", {
    fullName: input.fullName,
    email: input.email ?? null,
    phone: input.phone ?? null,
    acceptTerms: Boolean(input.acceptTerms),
  });
  if (!res.ok) return res;
  return { ok: true, data: mapCustomer(res.data) };
}
