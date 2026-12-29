import { apiRequest } from "@/lib/api/http";

export interface BoardTaskItem {
  taskCode: string;
  orderCode: string;
  status: string;
  assignedTo: string | null;
  readyByAt: string | null;
  packedAt: string | null;
  bayCode: string | null;
  vehicle: string;
  pincode: string;
  slotCode: string;
  slotDate: string;
  statusColor: "on_time" | "due_soon" | "late";
  urgent: boolean;
  progressPct: number;
  packageCodes?: string[];
}

export interface ChecklistItem {
  key: string;
  label: string;
  icon: string;
  help: string;
  checked: boolean;
}

export interface ChecklistGroup {
  profile: string;
  version: number;
  items: ChecklistItem[];
}

export interface PackageChecklistResponse {
  packageId: string;
  packageCode: string;
  sealed: boolean;
  groups: ChecklistGroup[];
  totalItems: number;
  checkedCount: number;
  complete: boolean;
}

export interface DispatchBayInfo {
  code: string;
  label: string;
  active: boolean;
  rules: Record<string, unknown>;
  shipments: Array<{
    orderCode: string;
    shipmentCode: string;
    vehicle: string;
    packedAt: string | null;
  }>;
}

export interface LatePacksReport {
  date: string;
  shifts: Array<{
    name: string;
    from: string;
    to: string;
    total: number;
    lateCount: number;
    latePct: number;
    avgMinutesLate: number;
  }>;
  packerCounts: Array<{ packerId: string; packedCount: number }>;
}

export async function getFulfilmentBoard(
  view: "pick" | "pack",
  filters?: { vehicle?: string; area?: string; slotCode?: string }
) {
  const qs = new URLSearchParams({ view });
  if (filters?.vehicle) qs.set("vehicle", filters.vehicle);
  if (filters?.area) qs.set("area", filters.area);
  if (filters?.slotCode) qs.set("slotCode", filters.slotCode);
  return apiRequest<{ view: string; items: BoardTaskItem[]; dueSoonMinutes: number }>(
    "GET",
    `/fulfilment/board?${qs.toString()}`
  );
}

export async function getPackageChecklist(packageId: string) {
  return apiRequest<PackageChecklistResponse>(
    "GET",
    `/fulfilment/packages/${encodeURIComponent(packageId)}/checklist`
  );
}

export async function updatePackageChecklist(packageId: string, checkedKeys: string[]) {
  return apiRequest<PackageChecklistResponse>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(packageId)}/checklist`,
    { checkedKeys }
  );
}

export async function completePackageChecklist(packageId: string) {
  return apiRequest<{
    packageId: string;
    packageCode: string;
    sealed: boolean;
    bayCode: string;
    packedAt: string;
  }>("POST", `/fulfilment/packages/${encodeURIComponent(packageId)}/complete`);
}

export function getMyPickListPdfUrl(): string {
  return "/api/v1/fulfilment/my-pick-list.pdf";
}

export async function listDispatchBays() {
  return apiRequest<{ bays: DispatchBayInfo[] }>("GET", "/fulfilment/bays");
}

export async function overridePackageBay(packageId: string, bayCode: string, reason: string) {
  return apiRequest<{ shipmentCode: string; bayCode: string }>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(packageId)}/bay`,
    { bayCode, reason }
  );
}

export async function getLatePacksReport(date?: string) {
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  return apiRequest<LatePacksReport>("GET", `/warehouse/reports/late-packs${qs}`);
}

export async function adminListChecklists() {
  return apiRequest<{
    templates: Array<{
      id: string;
      profile: string;
      items: Array<{ key: string; label: string; icon?: string; help?: string }>;
      version: number;
      active: boolean;
    }>;
  }>("GET", "/admin/packing-checklists");
}

export async function adminUpdateChecklist(payload: {
  profile: string;
  items: Array<{ key: string; label: string; icon?: string; help?: string }>;
  active: boolean;
}) {
  return apiRequest("PUT", "/admin/packing-checklists", payload);
}

export async function adminListDispatchBays() {
  return apiRequest<{
    bays: Array<{
      code: string;
      label: string;
      rules: Record<string, unknown>;
      active: boolean;
      sortOrder: number;
    }>;
  }>("GET", "/admin/dispatch-bays");
}

export async function adminUpdateDispatchBays(
  bays: Array<{
    code: string;
    label: string;
    rules: Record<string, unknown>;
    active: boolean;
    sortOrder: number;
  }>
) {
  return apiRequest("PUT", "/admin/dispatch-bays", { bays });
}

export async function adminListZoneTravelTimes() {
  return apiRequest<{
    zones: Array<{ pincode: string; travelMinutes: number; vanTravelMinutes: number }>;
  }>("GET", "/admin/zone-travel-times");
}

export async function adminUpdateZoneTravelTimes(
  zones: Array<{ pincode: string; travelMinutes: number; vanTravelMinutes: number }>
) {
  return apiRequest("PUT", "/admin/zone-travel-times", { zones });
}
