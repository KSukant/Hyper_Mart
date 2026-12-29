import { apiRequest } from "@/lib/api/http";

export interface InstallationRequestItem {
  id: string;
  requestCode: string;
  orderCode: string;
  productName: string;
  brandName: string;
  preferredDate: string | null;
  preferredWindow: string | null;
  status: string;
  brandTicketNo: string | null;
  technicianName: string | null;
  technicianPhone: string | null;
  scheduledAt: string | null;
  completedAt: string | null;
  slaDueAt: string | null;
  slaBreached: boolean;
  customerRating: number | null;
  customerFeedback: string | null;
  createdAt: string;
}

export async function getFitCheckTemplateApi(categoryCode: string) {
  return apiRequest<{
    categoryCode: string;
    version: number;
    questions: Array<{
      key: string;
      label: string;
      type: string;
      min?: number;
      options?: string[];
    }>;
  }>("GET", `/fit-check/templates/${encodeURIComponent(categoryCode)}`);
}

export async function submitFitCheckApi(product: string, answers: Record<string, unknown>) {
  return apiRequest<{
    id: string;
    productCode: string;
    templateCategory: string;
    templateVersion: number;
    outcome: "pass" | "tight" | "fail";
    warnings: string[];
    createdAt: string;
  }>("POST", "/fit-check", { product, answers });
}

export async function getInstallationTermsApi(categoryCode: string) {
  return apiRequest<{
    categoryCode: string;
    brandName: string;
    includedText: string;
    extraChargesText: string;
    slaHours: number;
    version: number;
  }>("GET", `/installation-terms/${encodeURIComponent(categoryCode)}`);
}

export async function listMyInstallationsApi() {
  return apiRequest<{ items: InstallationRequestItem[] }>("GET", "/me/installations");
}

export async function rateInstallationApi(requestCode: string, rating: number, feedback: string) {
  return apiRequest<InstallationRequestItem>(
    "POST",
    `/me/installations/${encodeURIComponent(requestCode)}/rate`,
    { rating, feedback }
  );
}

export async function staffListInstallationsApi(status?: string) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ items: InstallationRequestItem[] }>("GET", `/staff/installations${qs}`);
}

export async function staffRegisterBrandTicketApi(
  requestCode: string,
  payload: {
    brandTicketNo: string;
    technicianName?: string;
    technicianPhone?: string;
    scheduledAt?: string;
  }
) {
  return apiRequest<InstallationRequestItem>(
    "POST",
    `/staff/installations/${encodeURIComponent(requestCode)}/register-brand`,
    payload
  );
}

export async function staffUpdateInstallationStatusApi(
  requestCode: string,
  status: "awaiting_brand" | "scheduled" | "in_progress" | "completed" | "cancelled",
  note: string
) {
  return apiRequest<InstallationRequestItem>(
    "POST",
    `/staff/installations/${encodeURIComponent(requestCode)}/status`,
    { status, note }
  );
}

export async function adminListFitTemplatesApi() {
  return apiRequest<{
    templates: Array<{
      id: string;
      categoryCode: string;
      questions: Array<Record<string, unknown>>;
      version: number;
      active: boolean;
    }>;
  }>("GET", "/admin/fit-check-templates");
}

export async function adminUpsertFitTemplateApi(payload: {
  categoryCode: string;
  questions: Array<Record<string, unknown>>;
  active: boolean;
}) {
  return apiRequest("PUT", "/admin/fit-check-templates", payload);
}

export async function adminListInstallationTermsApi() {
  return apiRequest<{
    terms: Array<{
      id: string;
      categoryCode: string;
      brandName: string | null;
      includedText: string;
      extraChargesText: string;
      slaHours: number;
      version: number;
      active: boolean;
    }>;
  }>("GET", "/admin/installation-terms");
}

export async function adminUpsertInstallationTermsApi(payload: {
  categoryCode: string;
  brandName?: string | null;
  includedText: string;
  extraChargesText: string;
  slaHours: number;
  active: boolean;
}) {
  return apiRequest("PUT", "/admin/installation-terms", payload);
}
