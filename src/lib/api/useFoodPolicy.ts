import { useEffect, useState } from "react";
import { apiRequest } from "./http";

export interface FoodPolicy {
  freeDeliveryThresholdPaise: number;
  deliveryFeeTiers: { maxKm: number; feePaise: number }[];
  coldChainFeePaise: number;
  maxDeliveryKm: number;
  complaintHours: { fresh: number; shortLife: number };
  minShelfLifeDays: Record<string, number>;
  weightTolerancePct: number;
  overweightNoExtraCharge: boolean;
  gradeDiscounts: { A: number; B: number; C: number; capPct: number };
}

export const DEFAULT_FOOD_POLICY: FoodPolicy = {
  freeDeliveryThresholdPaise: 30000,
  deliveryFeeTiers: [
    { maxKm: 5, feePaise: 2500 },
    { maxKm: 10, feePaise: 4000 },
    { maxKm: 15, feePaise: 6000 },
  ],
  coldChainFeePaise: 0,
  maxDeliveryKm: 15,
  complaintHours: { fresh: 12, shortLife: 24 },
  minShelfLifeDays: { leafy: 1, fresh: 2, milk: 2, bakery: 2, packaged: 30 },
  weightTolerancePct: 10,
  overweightNoExtraCharge: true,
  gradeDiscounts: { A: 0, B: 10, C: 25, capPct: 35 },
};

let _cachedPolicy: FoodPolicy | null = null;
let _inflight: Promise<FoodPolicy> | null = null;

export function useFoodPolicy(): FoodPolicy {
  const [policy, setPolicy] = useState<FoodPolicy>(_cachedPolicy ?? DEFAULT_FOOD_POLICY);

  useEffect(() => {
    if (_cachedPolicy) return;
    if (!_inflight) {
      _inflight = apiRequest<FoodPolicy>("GET", "/policies/food")
        .then((res) => {
          if (res.ok) {
            _cachedPolicy = res.data;
            return res.data;
          }
          return DEFAULT_FOOD_POLICY;
        })
        .catch(() => DEFAULT_FOOD_POLICY);
    }
    void _inflight.then((data) => setPolicy(data));
  }, []);

  return policy;
}
