import { apiRequest } from "@/lib/api/http";

export interface CoachRailItem {
  id: string;
  productSlug?: string | null;
  name: string;
  step: string;
  stepLabel: string;
  sortOrder: number;
  waitMinutes: number;
  actives: string[];
  planActive: boolean;
  planDays: string[];
  nightReminder: boolean;
  startedOn?: string | null;
  checkinDueOn?: string | null;
  isCandidate?: boolean;
}

export interface CoachClash {
  timeOfDay: "AM" | "PM";
  activeA: string;
  activeB: string;
  reason: string;
  moveTo: "am" | "pm";
  itemId: string;
}

export interface CoachMissingTip {
  timeOfDay: "AM" | "PM";
  stepKey: string;
  label: string;
  tip: string;
  suggestedProduct: { slug: string; name: string } | null;
}

export interface IntroPlan {
  activeKey: string;
  label: string;
  week1Days: string[];
  week2Days: string[];
  week3Days: string[];
  checkinDays: number;
  guidance: string;
}

export interface RoutinePreviewData {
  amRail: CoachRailItem[];
  pmRail: CoachRailItem[];
  clashes: CoachClash[];
  missingTips: CoachMissingTip[];
  candidate: CoachRailItem | null;
  introPlan: IntroPlan | null;
  rules: {
    stepKey: string;
    label: string;
    sortOrder: number;
    timeOfDay: string;
    waitMinutes: number;
    tipText: string;
  }[];
}

export interface RoutineStepRule {
  stepKey: string;
  label: string;
  sortOrder: number;
  timeOfDay: string;
  waitMinutes: number;
  requiredAfterKeys: string[];
  tipText: string;
  active: boolean;
}

export async function getRoutinePreviewApi(candidateSlug?: string) {
  const q = candidateSlug ? `?candidateSlug=${encodeURIComponent(candidateSlug)}` : "";
  return apiRequest<RoutinePreviewData>("GET", `/me/routine/preview${q}`);
}

export async function patchRoutineItemCoachApi(
  itemId: string,
  body: {
    startedOn?: string;
    planActive?: boolean;
    planDays?: string[];
    nightReminder?: boolean;
    moveTo?: "am" | "pm";
  }
) {
  return apiRequest<{ item: CoachRailItem; timeOfDay: string }>(
    "PATCH",
    `/me/routine/items/${encodeURIComponent(itemId)}`,
    body
  );
}

export async function submitSkinCheckinApi(
  itemId: string,
  body: { feeling: "great" | "mild_tingle" | "irritated"; note?: string }
) {
  return apiRequest<{ id: string; itemId: string; feeling: string; advice: string; checkedAt: string }>(
    "POST",
    `/me/routine/items/${encodeURIComponent(itemId)}/checkin`,
    body
  );
}

export async function adminGetRoutineRulesApi() {
  return apiRequest<{ rules: RoutineStepRule[] }>("GET", "/admin/beauty/routine-rules");
}

export async function adminPutRoutineRulesApi(rules: RoutineStepRule[]) {
  return apiRequest<{ rules: RoutineStepRule[] }>("PUT", "/admin/beauty/routine-rules", { rules });
}

export async function adminGetIntroPlansApi() {
  return apiRequest<{ plans: (IntroPlan & { active: boolean })[] }>("GET", "/admin/beauty/intro-plans");
}

export async function adminPutIntroPlansApi(plans: (IntroPlan & { active: boolean })[]) {
  return apiRequest<{ plans: (IntroPlan & { active: boolean })[] }>("PUT", "/admin/beauty/intro-plans", { plans });
}
