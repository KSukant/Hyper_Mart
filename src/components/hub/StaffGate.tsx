import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Lock, Loader2 } from "lucide-react";
import {
  PORTALS,
  ROLES,
  canOpen,
  findStaff,
  loginPath,
  portalsForPath,
  type StaffMember,
  type StaffPortal,
} from "@/lib/staff";
import { useStaffSession } from "@/store/staffSession";
import { useStaffReady } from "@/store/staffBoot";
import { isApiDataSource } from "@/lib/api/http";
import { ensureStaffData } from "@/lib/api/staffSync";

interface GateValue { staff: StaffMember; portal: StaffPortal }
const GateContext = createContext<GateValue | null>(null);

/** The staff member the gate let through for this page (null outside a gated layout). */
export const useGateStaff = () => useContext(GateContext);

/** Old login URLs that now redirect to /login/[portal]; they must not be gated. */
const UNGATED = ["/admin/login", "/warehouse/login"];

const INACTIVE = "This account is switched off. Ask an admin.";

type Decision =
  | { kind: "loading" }
  | { kind: "public" }
  | { kind: "allow"; value: GateValue }
  | { kind: "denied"; staff: StaffMember; portal: StaffPortal }
  | { kind: "inactive"; portal: StaffPortal }
  | { kind: "login"; portal: StaffPortal };

/**
 * Guards every staff layout (/admin, /portal, /warehouse, /delivery-partner):
 *  - before the session loads: a small loading state (never the page, then a jump);
 *  - not signed in to this page's portal: redirect to /login/{portal}?next=…;
 *  - account switched off: sign out and show the message on the login page;
 *  - signed in but the role may not open this page: a "no access" card.
 */
export function StaffGate({ children, prefer }: { children: ReactNode; prefer?: StaffPortal }) {
  const pathname = useLocation().pathname || "/";
  const navigate = useNavigate();
  const ready = useStaffReady();
  const sessions = useStaffSession((s) => s.sessions);
  const overrides = useStaffSession((s) => s.overrides);
  const signOut = useStaffSession((s) => s.signOut);

  const decision = useMemo<Decision>(() => {
    if (UNGATED.some((p) => pathname === p || pathname.startsWith(p + "/"))) return { kind: "public" };
    if (!ready) return { kind: "loading" };
    const candidates = portalsForPath(pathname);
    if (!candidates.length) return { kind: "public" };
    const ordered = prefer && candidates.includes(prefer) ? [prefer, ...candidates.filter((p) => p !== prefer)] : candidates;
    let denied: Decision | null = null;
    for (const portal of ordered) {
      const id = sessions[portal]?.employeeId;
      const staff = id ? findStaff(id, overrides) : undefined;
      if (!staff) continue;
      if (!staff.active) return { kind: "inactive", portal };
      if (ROLES[staff.role].portal === portal && canOpen(staff.role, pathname)) return { kind: "allow", value: { staff, portal } };
      denied ??= { kind: "denied", staff, portal };
    }
    return denied ?? { kind: "login", portal: ordered[0] };
  }, [pathname, ready, sessions, overrides, prefer]);

  // api mode: once someone is let in, load their data and open the live stream.
  const allowed = decision.kind === "allow";
  useEffect(() => {
    if (allowed && isApiDataSource()) void ensureStaffData();
  }, [allowed]);

  useEffect(() => {
    if (decision.kind === "inactive") {
      signOut(decision.portal, INACTIVE);
      navigate(loginPath(decision.portal), { replace: true });
    } else if (decision.kind === "login") {
      navigate(loginPath(decision.portal, pathname + window.location.search), { replace: true });
    }
  }, [decision, pathname, navigate, signOut]);

  switch (decision.kind) {
    case "public":
      return <>{children}</>;
    case "allow":
      return <GateContext.Provider value={decision.value}>{children}</GateContext.Provider>;
    case "denied":
      return <NoAccess staff={decision.staff} />;
    default:
      return <GateLoading />;
  }
}

export function GateLoading() {
  return (
    <div className="grid min-h-screen place-items-center bg-[#F5F7F6]" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-600">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Checking your sign-in…
      </div>
    </div>
  );
}

function NoAccess({ staff }: { staff: StaffMember }) {
  const role = ROLES[staff.role];
  const portal = PORTALS[role.portal];
  return (
    <div className="grid min-h-screen place-items-center bg-[#F5F7F6] p-4">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm" data-testid="no-access">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-rose-50 text-rose-600">
          <Lock className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="mt-4 text-lg font-black text-gray-900">You don&apos;t have access to this page</h1>
        <p className="mt-2 text-sm text-gray-600">
          You are signed in to the {portal.label} portal as <strong>{staff.name}</strong> ({role.label}, {staff.employeeId}).
          This page is not part of your role.
        </p>
        <Link
          to={role.home}
          className="mt-5 inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-bold text-white"
          style={{ backgroundColor: portal.color }}
        >
          Go to my home page
        </Link>
      </div>
    </div>
  );
}
