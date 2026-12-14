"use client";
/** Guards a staff portal: no session → that portal's login; wrong role for this page → a clear
 *  "not for your role" card with a link to the person's own home page. */
import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ShieldAlert, LogOut } from "lucide-react";
import { ROLES, PORTAL_INFO, canOpen, type StaffPortal } from "@/lib/staff";
import { useStaffSession, useStaffUser } from "@/store/staffSession";

export function StaffGate({ portal, children }: { portal: StaffPortal; children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const hydrated = useStaffSession((s) => s.hydrated);
  const member = useStaffUser(portal);

  useEffect(() => {
    if (hydrated && !member) router.replace(`/login/${portal}?next=${encodeURIComponent(pathname)}`);
  }, [hydrated, member, portal, pathname, router]);

  if (!hydrated || !member) return <div className="min-h-screen bg-[#F7F8F7]" aria-busy="true" />;

  if (!canOpen(member, pathname)) {
    const role = ROLES[member.role];
    return (
      <div className="grid min-h-screen place-items-center bg-[#F7F8F7] p-4">
        <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-xl ring-1 ring-black/5">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-[#033129] text-[#C6F04A]">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-extrabold text-neutral-900">Not part of your role</h1>
          <p className="mt-2 text-sm text-neutral-500">
            {member.name} is signed in to the {PORTAL_INFO[portal].name} as <b>{role.label}</b>. This page belongs to another role.
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Link href={role.home} className="rounded-xl bg-[#033129] px-4 py-2.5 text-sm font-bold text-white">Go to my workspace</Link>
            <button
              onClick={() => { useStaffSession.getState().signOut(portal); }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-neutral-100 px-4 py-2.5 text-sm font-bold text-neutral-700"
            >
              <LogOut className="h-4 w-4" /> Switch account
            </button>
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

/** Name, role and a sign-out button for any staff top bar. */
export function StaffBadge({ portal, dark = false }: { portal: StaffPortal; dark?: boolean }) {
  const member = useStaffUser(portal);
  const router = useRouter();
  if (!member) return null;
  const initials = member.name.split(" ").map((p) => p[0]).join("").slice(0, 2);
  return (
    <div className="flex items-center gap-2" data-testid="staff-badge">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#087A4A] text-xs font-bold text-white">{initials}</div>
      <div className="hidden leading-tight md:block">
        <div className={dark ? "text-xs font-bold text-white" : "text-xs font-bold text-neutral-900"}>{member.name}</div>
        <div className={dark ? "text-[10px] text-white/60" : "text-[10px] text-neutral-500"}>{ROLES[member.role].label} · {member.employeeId}</div>
      </div>
      <button
        onClick={() => { useStaffSession.getState().signOut(portal); router.push(`/login/${portal}`); }}
        className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
        title="Sign out"
      >
        <LogOut className="h-3.5 w-3.5" /><span className="hidden lg:inline">Sign out</span>
      </button>
    </div>
  );
}
