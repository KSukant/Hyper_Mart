import { codRules, deliveryRules } from "@/mocks";
import { apiRequest, isApiDataSource } from "./http";
import type { ApiResult } from "./types";

export interface HelpFacts {
  launchCities: string[];
  serviceablePincodes: Array<{
    pincode: string;
    area: string;
    codEligible: boolean;
    sameDayFresh: boolean;
  }>;
  deliveryRules: {
    freeDeliveryThresholdPaise: number;
    memberFreeDeliveryThresholdPaise: number;
    smallOrderMinimumPaise: number;
    baseFeeByBandPaise: Record<string, number>;
    coldChainFeePaise: number;
    heavyItemFeePaise: number;
  };
  codRules: {
    enabled: boolean;
    feePaise: number;
    maxOrderValuePaise: number | null;
  };
  returnWindowsDays: {
    food_fresh: number;
    food_packed: number;
    beauty: number;
    fashion: number;
    electronics: number;
  };
  paymentWindowMinutes: number;
  deliveryCodeDigits: number;
  supportSlaHours: { high: number; normal: number };
  supportHours: string;
  supportContact: {
    phone: string;
    email: string;
    isPlaceholder: boolean;
  };
}

export const DEFAULT_HELP_FACTS: HelpFacts = {
  launchCities: ["Coimbatore"],
  serviceablePincodes: [
    { pincode: "641004", area: "Peelamedu", codEligible: true, sameDayFresh: true },
    { pincode: "641002", area: "RS Puram", codEligible: true, sameDayFresh: true },
    { pincode: "641012", area: "Gandhipuram", codEligible: true, sameDayFresh: true },
    { pincode: "641018", area: "Race Course", codEligible: true, sameDayFresh: true },
  ],
  deliveryRules: {
    freeDeliveryThresholdPaise: deliveryRules.freeDeliveryThreshold * 100,
    memberFreeDeliveryThresholdPaise: deliveryRules.memberFreeDeliveryThreshold * 100,
    smallOrderMinimumPaise: 9900,
    baseFeeByBandPaise: { A: 2900, B: 3900, C: 5900 },
    coldChainFeePaise: deliveryRules.coldChainFee * 100,
    heavyItemFeePaise: 9900,
  },
  codRules: {
    enabled: true,
    feePaise: codRules.fee * 100,
    maxOrderValuePaise: codRules.maxOrderValue * 100,
  },
  returnWindowsDays: {
    food_fresh: 0,
    food_packed: 1,
    beauty: 3,
    fashion: 3,
    electronics: 5,
  },
  paymentWindowMinutes: 15,
  deliveryCodeDigits: 4,
  supportSlaHours: { high: 4, normal: 24 },
  supportHours: "9:00 AM - 9:00 PM IST (Mon-Sun)",
  supportContact: {
    phone: "Configure support phone in Help Center settings (placeholder)",
    email: "support@hypermart.example (placeholder)",
    isPlaceholder: true,
  },
};

export async function fetchHelpFactsApi(): Promise<ApiResult<HelpFacts>> {
  if (!isApiDataSource()) {
    return { ok: true, data: DEFAULT_HELP_FACTS };
  }
  return apiRequest<HelpFacts>("GET", "/help/facts");
}
