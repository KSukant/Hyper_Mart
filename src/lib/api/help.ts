import { codRules, deliveryRules } from "@/mocks";
import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmSupportCase } from "@/store/hmTypes";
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

export type ComplaintCategory =
  | "damaged_item"
  | "missing_item"
  | "wrong_item"
  | "quality_complaint"
  | "late_delivery"
  | "payment_issue"
  | "other";

export interface CustomerComplaintSummary {
  caseCode: string;
  orderCode: string | null;
  category: ComplaintCategory | string;
  priority: "high" | "normal" | string;
  status: string;
  assignedTo: string | null;
  routedTo: string | null;
  slaDueAt: string | null;
  createdAt: string;
  preferredResolution?: string | null;
  contactPreference?: string | null;
  duplicate?: boolean;
}

export interface CustomerComplaintMessage {
  authorRole: string;
  body: string;
  at: string;
}

export interface CustomerComplaintDetail extends CustomerComplaintSummary {
  messages: CustomerComplaintMessage[];
  refundStatus?: string | null;
  replacementStatus?: string | null;
}

function mapHmCaseToCustomerSummary(c: HmSupportCase): CustomerComplaintSummary {
  return {
    caseCode: c.id,
    orderCode: c.orderId || null,
    category: c.category,
    priority: c.priority,
    status: c.status,
    assignedTo: c.assignedTo ?? null,
    routedTo: c.routedTo ?? null,
    slaDueAt: null,
    createdAt: c.createdAt,
  };
}

export async function createCustomerComplaintApi(input: {
  orderCode?: string | null;
  category: ComplaintCategory;
  message: string;
  photoObjectKey?: string | null;
  preferredResolution?: "refund" | "replacement" | "call_me";
  contactPreference?: "in_app" | "phone" | "email";
  itemCodes?: string[];
  customerId?: string;
}): Promise<ApiResult<CustomerComplaintSummary>> {
  if (!isApiDataSource()) {
    const actor: HmActor = {
      id: input.customerId || "cust-1",
      name: "Customer",
      role: "customer" as unknown as HmActor["role"],
      portal: "customer",
    };
    const existing = useHm
      .getState()
      .supportCases.find(
        (c) =>
          c.orderId === (input.orderCode ?? "") &&
          String(c.category).toLowerCase() === input.category &&
          c.status !== "resolved" &&
          c.status !== "closed"
      );
    if (existing) {
      return { ok: true, data: { ...mapHmCaseToCustomerSummary(existing), duplicate: true } };
    }
    const res = await performAction({
      actor,
      action: "create",
      entity: "support_case",
      id: input.orderCode || "GENERAL",
      payload: {
        category: input.category,
        message: input.message,
        customerId: input.customerId,
      },
      reason: input.message,
    });
    if (!res.ok) return res as ApiResult<CustomerComplaintSummary>;
    const created = res.data as HmSupportCase;
    return { ok: true, data: mapHmCaseToCustomerSummary(created) };
  }

  return apiRequest<CustomerComplaintSummary>("POST", "/support/cases", {
    orderCode: input.orderCode || null,
    category: input.category,
    message: input.message,
    photoObjectKey: input.photoObjectKey || null,
    preferredResolution: input.preferredResolution,
    contactPreference: input.contactPreference,
    itemCodes: input.itemCodes,
  });
}

export async function fetchMyComplaintsApi(): Promise<
  ApiResult<{ items: CustomerComplaintSummary[]; count: number }>
> {
  if (!isApiDataSource()) {
    const items = useHm.getState().supportCases.map(mapHmCaseToCustomerSummary);
    return { ok: true, data: { items, count: items.length } };
  }
  return apiRequest("GET", "/support/cases/my");
}

export async function fetchMyComplaintDetailApi(
  caseCode: string
): Promise<ApiResult<CustomerComplaintDetail>> {
  if (!isApiDataSource()) {
    const c = useHm.getState().supportCases.find((x) => x.id === caseCode);
    if (!c) {
      return { ok: false, error: { code: "NOT_FOUND", message: "Complaint not found" } };
    }
    return {
      ok: true,
      data: {
        ...mapHmCaseToCustomerSummary(c),
        messages: c.messages
          .filter((m) => m.visibility !== "internal")
          .map((m) => ({ authorRole: m.senderRole, body: m.body, at: m.at })),
      },
    };
  }
  return apiRequest("GET", `/support/cases/my/${encodeURIComponent(caseCode)}`);
}

export async function replyMyComplaintApi(
  caseCode: string,
  body: string
): Promise<ApiResult<CustomerComplaintDetail>> {
  if (!isApiDataSource()) {
    const actor: HmActor = {
      id: "cust-1",
      name: "Customer",
      role: "customer" as unknown as HmActor["role"],
      portal: "customer",
    };
    const res = await performAction({
      actor,
      action: "reply",
      entity: "support_case",
      id: caseCode,
      payload: { body, internal: false },
    });
    if (!res.ok) return res as ApiResult<CustomerComplaintDetail>;
    return fetchMyComplaintDetailApi(caseCode);
  }
  return apiRequest("POST", `/support/cases/my/${encodeURIComponent(caseCode)}/reply`, { body });
}

export async function markComplaintResolvedApi(
  caseCode: string
): Promise<ApiResult<CustomerComplaintDetail>> {
  if (!isApiDataSource()) {
    const actor: HmActor = {
      id: "cust-1",
      name: "Customer",
      role: "customer" as unknown as HmActor["role"],
      portal: "customer",
    };
    const res = await performAction({
      actor,
      action: "resolve",
      entity: "support_case",
      id: caseCode,
      payload: { resolutionNote: "Marked resolved by customer" },
    });
    if (!res.ok) return res as ApiResult<CustomerComplaintDetail>;
    return fetchMyComplaintDetailApi(caseCode);
  }
  return apiRequest("POST", `/support/cases/my/${encodeURIComponent(caseCode)}/resolve`, {});
}
