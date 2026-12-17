import type { ActionErrorCode, ActionResult } from "@/lib/orderFlow";
import type { HmActor } from "@/store/hmTypes";
import { findStaff, type StaffMember } from "@/lib/staff";
import { useStaffSession } from "@/store/staffSession";

export type ApiResult<T> =
  | { ok: true; data: T; message?: string }
  | {
      ok: false;
      error: {
        code: ActionErrorCode | string;
        message: string;
        status?: number;
        details?: unknown;
      };
    };

export function toApiResult<T>(res: ActionResult<T>): ApiResult<T> {
  return res;
}

export function staffActor(staff: StaffMember): HmActor {
  return {
    id: staff.employeeId,
    name: staff.name,
    role: staff.role,
  };
}

export function activePortalActor(portal: StaffMember["role"] extends never ? never : "admin" | "support" | "finance" | "operations" | "warehouse" | "delivery"): HmActor | null {
  const { sessions, overrides } = useStaffSession.getState();
  const id = sessions[portal]?.employeeId;
  const staff = id ? findStaff(id, overrides) : undefined;
  return staff ? staffActor(staff) : null;
}

export function customerActor(customerId: string, customerName: string): HmActor {
  return {
    id: customerId,
    name: customerName,
    role: "customer",
    portal: "customer",
  };
}
