import { useNavigate } from "react-router";
import { LogOut } from "lucide-react";
import { PORTALS, ROLES, loginPath } from "@/lib/staff";
import { useStaffSession } from "@/store/staffSession";
import { useHub } from "@/store/hub";
import { cn } from "@/lib/cn";
import { isApiDataSource } from "@/lib/api/http";
import { logoutAllStaffApi } from "@/lib/api/staffAuth";
import { useGateStaff } from "./StaffGate";

/** Name, role, employee ID and a Sign out button for the signed-in staff member of this page. */
export function StaffUserChip({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const signOut = useStaffSession((s) => s.signOut);
  if (!gate) return null;
  const { staff, portal } = gate;
  const initials = staff.name.split(" ").map((p) => p[0]).join("").slice(0, 2);

  const onSignOut = () => {
    useHub.getState().logSignIn(staff, "Signed out");
    signOut(portal);
    navigate(loginPath(portal), { replace: true });
  };

  const onSignOutEverywhere = async () => {
    await logoutAllStaffApi();
    onSignOut();
  };

  return (
    <div className="flex items-center gap-2" data-testid="staff-chip">
      <span
        className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full text-xs font-black text-white"
        style={{ backgroundColor: PORTALS[portal].color }}
        aria-hidden
      >
        {initials}
      </span>
      {!compact && (
        <div className="hidden min-w-0 text-left leading-tight sm:block">
          <p className={cn("truncate text-xs font-bold", dark ? "text-white" : "text-gray-900")} data-testid="staff-name">{staff.name}</p>
          <p className={cn("truncate text-[10px] font-medium", dark ? "text-white/70" : "text-gray-500")}>
            <span data-testid="staff-role">{ROLES[staff.role].label}</span> · <span data-testid="staff-id">{staff.employeeId}</span>
          </p>
        </div>
      )}
      <button
        type="button"
        onClick={onSignOut}
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition",
          dark ? "bg-white/10 text-white hover:bg-white/20" : "bg-rose-50 text-rose-700 hover:bg-rose-100",
        )}
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden />
        <span>Sign out</span>
      </button>
      {isApiDataSource() && portal === "admin" && !dark && (
        <button
          type="button"
          onClick={() => void onSignOutEverywhere()}
          data-testid="sign-out-all"
          title="End every session of this account on all devices"
          className={cn(
            "hidden h-8 items-center rounded-xl px-2.5 text-[11px] font-bold transition lg:inline-flex",
            dark ? "bg-white/10 text-white hover:bg-white/20" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200",
          )}
        >
          Sign out all sessions
        </button>
      )}
    </div>
  );
}
