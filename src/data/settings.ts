import {
  deliveryRules,
  codRules,
  membershipPlans,
  paymentMethods,
  orderChangeRules,
  gstin,
} from "@/mocks/rules";

export {
  deliveryRules,
  codRules,
  membershipPlans,
  paymentMethods,
  orderChangeRules,
  gstin,
};

export interface OperationalSettings {
  freeDeliveryThreshold: number;
  memberFreeDeliveryThreshold: number;
  autoRefundDays: number;
  enforce2FA: boolean;
  allowWorkerSelfClaim: boolean;
}

export const DEFAULT_OPERATIONAL_SETTINGS: OperationalSettings = {
  freeDeliveryThreshold: deliveryRules.freeDeliveryThreshold,
  memberFreeDeliveryThreshold: deliveryRules.memberFreeDeliveryThreshold,
  autoRefundDays: 5,
  enforce2FA: true,
  allowWorkerSelfClaim: false,
};
