import { create } from "zustand";
import { apiRequest, uploadImageApi } from "@/lib/api/http";
import type { ApiResult } from "@/lib/api/types";

export type SkinType = "oily" | "dry" | "combination" | "normal" | "sensitive";
export type BeautyConcern = "acne" | "pigmentation" | "dullness" | "ageing" | "dryness";
export type HairType = "straight" | "wavy" | "curly" | "coily";
export type ScalpType = "oily" | "dry" | "normal";
export type Undertone = "warm" | "cool" | "neutral";
export type FitPreference = "snug" | "regular" | "relaxed";
export type DeviceUse = "study" | "office" | "gaming" | "editing" | "streaming" | "calls";
export type BudgetBand = "under_30k" | "30k_60k" | "60k_1l" | "above_1l";

export interface MeProfileData {
  fit: {
    height_cm?: number;
    weight_kg?: number;
    usual_sizes?: { tops?: string; bottoms?: string; footwear?: string };
    fit_preference?: FitPreference;
  };
  beauty: {
    skin_type?: SkinType;
    concerns?: BeautyConcern[];
    hair_type?: HairType;
    scalp?: ScalpType;
    my_shade?: { family?: string; undertone?: Undertone };
  };
  device_use: {
    uses?: DeviceUse[];
    hours_per_day?: number;
    budget_band?: BudgetBand;
  };
  strengthPct: number;
  updatedAt: string | null;
}

export interface PendingFeedbackItem {
  orderItemId: string;
  orderCode: string;
  productId: string;
  slug: string;
  name: string;
  variantLabel: string;
  domain: "food" | "fashion" | "beauty" | "electronics";
  imageUrl: string | null;
  deliveredAt: string;
}

export interface ProductInsightsData {
  slug: string;
  domain: "food" | "fashion" | "beauty" | "electronics";
  n: number;
  enoughData: boolean;
  summary: Record<string, unknown>;
  segments: Record<string, unknown>;
}

interface MeProfileState {
  profile: MeProfileData | null;
  loading: boolean;
  loaded: boolean;
  fetchProfile: () => Promise<MeProfileData | null>;
  saveProfile: (patch: {
    fit?: MeProfileData["fit"];
    beauty?: MeProfileData["beauty"];
    device_use?: MeProfileData["device_use"];
  }) => Promise<ApiResult<MeProfileData>>;
  reset: () => void;
}

export const useMeProfileStore = create<MeProfileState>((set, get) => ({
  profile: null,
  loading: false,
  loaded: false,
  fetchProfile: async () => {
    if (get().loading) return get().profile;
    set({ loading: true });
    const res = await apiRequest<MeProfileData>("GET", "/me/profile");
    if (res.ok) {
      set({ profile: res.data, loading: false, loaded: true });
      return res.data;
    }
    set({ loading: false, loaded: true });
    return null;
  },
  saveProfile: async (patch) => {
    const prev = get().profile;
    const res = await apiRequest<MeProfileData>("PUT", "/me/profile", patch);
    if (res.ok) {
      set({ profile: res.data, loaded: true });
    } else if (prev) {
      set({ profile: prev });
    }
    return res;
  },
  reset: () => set({ profile: null, loading: false, loaded: false }),
}));

export async function getPendingFeedbackApi(orderCode?: string) {
  const qs = orderCode ? `?order=${encodeURIComponent(orderCode)}` : "";
  return apiRequest<{ items: PendingFeedbackItem[]; helpedCount: number }>(
    "GET",
    `/me/feedback/pending${qs}`
  );
}

export async function submitFeedbackBatchApi(
  items: Array<{ orderItemId: string; tags: Record<string, unknown>; photoKey?: string | null }>
) {
  return apiRequest<{ saved: number; helpedCount: number }>("POST", "/me/feedback", { items });
}

export async function uploadFeedbackPhotoApi(file: File) {
  return uploadImageApi("feedback-photo", file);
}

export async function getProductInsightsApi(slug: string) {
  return apiRequest<ProductInsightsData>("GET", `/products/${encodeURIComponent(slug)}/insights`);
}
