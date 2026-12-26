import { apiRequest } from "./http";

/** Technician visit request: saved as a real support case (shows in My complaints). */
export function requestTechnicianVisitApi(input: {
  category: string;
  brand: string;
  pincode: string;
  slot: string;
  orderCode?: string;
}) {
  return apiRequest<{ caseCode?: string; id?: string }>("POST", "/support/cases", {
    orderCode: input.orderCode ?? null,
    category: "service_visit",
    message: `Technician visit requested for ${input.brand} ${input.category}. Pincode ${input.pincode}. Preferred slot: ${input.slot}.`,
    contactPreference: "phone",
  });
}
