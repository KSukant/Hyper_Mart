"use client";
/** One sign-in page per staff portal (/login/admin, /login/support, …). Dummy auth: employee ID + PIN 1234.
 *  Only accounts whose role belongs to this portal can sign in here. */
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { notFound, useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, KeyRound, LogIn, UserRound } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import { PORTAL_INFO, ROLES, canOpen, staffOfPortal, type StaffPortal } from "@/lib/staff";
import { useHub } from "@/store/hub";
import { useStaffSession, useStaffUser } from "@/store/staffSession";

const PORTALS = Object.keys(PORTAL_INFO) as StaffPortal[];

const BLURB: Record<StaffPortal, string> = {
  admin: "Catalogue, staff accounts, roles and platform settings.",
  support: "Customer cases, return approvals and pickups.",
  finance: "Refund release, COD settlement and the payment ledger.",
  operations: "Release orders to warehouses and watch every hub.",
  warehouse: "Manager, pickers, packers, quality checkers and inventory officers.",
  delivery: "Your deliveries, COD cash and return pickups.",
};

function LoginForm({ portal }: { portal: StaffPortal }) {
  const router = useRouter();
  const params = useSearchParams();
  const hydrated = useStaffSession((s) => s.hydrated);
  const signedIn = useStaffUser(portal);
  const allStaff = useHub((s) => s.staff);
  const staff = useMemo(() => staffOfPortal(allStaff, portal), [allStaff, portal]);
  const [employeeId, setEmployeeId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const info = PORTAL_INFO[portal];

  // Already signed in to this portal: go straight to work.
  useEffect(() => {
    if (!hydrated || !signedIn) return;
    const next = params.get("next");
    router.replace(next && next.startsWith("/") && canOpen(signedIn, next) ? next : ROLES[signedIn.role].home);
  }, [hydrated, signedIn, params, router]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = useStaffSession.getState().signIn(portal, employeeId, pin);
    if (!r.ok) setError(r.error);
  };

  return (
    <main className="grid min-h-screen bg-[#F4F6F4] lg:grid-cols-[1fr_1.1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex" style={{ background: `linear-gradient(160deg, #033129, ${info.accent})` }}>
        <Logo light size="md" variant="compact" href="/" subtitle="Staff sign-in" />
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#C6F04A]">HyperMart</p>
          <h1 className="mt-3 text-4xl font-extrabold leading-tight">{info.name}</h1>
          <p className="mt-3 max-w-sm text-white/75">{BLURB[portal]}</p>
        </div>
        <p className="text-xs text-white/50">Demo sign-in. Every account uses PIN 1234 until the real backend is connected.</p>
      </section>

      <section className="flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-md">
          <Link href="/" className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-neutral-500 hover:text-neutral-900">
            <ArrowLeft className="h-4 w-4" /> All portals
          </Link>
          <h2 className="text-2xl font-extrabold text-neutral-900 lg:hidden">{info.name}</h2>
          <h2 className="hidden text-2xl font-extrabold text-neutral-900 lg:block">Sign in</h2>
          <p className="mt-1 text-sm text-neutral-500">Use your employee ID and PIN.</p>

          <form onSubmit={submit} className="mt-6 space-y-3 rounded-3xl bg-white p-6 shadow-card ring-1 ring-black/5">
            <label className="block">
              <span className="text-xs font-bold text-neutral-600">Employee ID</span>
              <div className="mt-1 flex items-center gap-2 rounded-xl border border-neutral-200 px-3 focus-within:border-[#087A4A]">
                <UserRound className="h-4 w-4 text-neutral-400" />
                <input name="employeeId" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setError(""); }} placeholder="e.g. WH-401" className="w-full bg-transparent py-2.5 text-sm outline-none" autoComplete="username" />
              </div>
            </label>
            <label className="block">
              <span className="text-xs font-bold text-neutral-600">PIN</span>
              <div className="mt-1 flex items-center gap-2 rounded-xl border border-neutral-200 px-3 focus-within:border-[#087A4A]">
                <KeyRound className="h-4 w-4 text-neutral-400" />
                <input name="pin" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => { setPin(e.target.value); setError(""); }} placeholder="4 digits" className="w-full bg-transparent py-2.5 text-sm outline-none" autoComplete="current-password" />
              </div>
            </label>
            {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
            <button type="submit" className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#033129] py-3 text-sm font-bold text-white hover:bg-[#07563F]">
              <LogIn className="h-4 w-4" /> Sign in
            </button>
          </form>

          <div className="mt-6">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-neutral-500">Demo accounts · tap to fill (PIN 1234)</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {staff.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={!s.active}
                    onClick={() => { setEmployeeId(s.employeeId); setPin("1234"); setError(""); }}
                    className="w-full rounded-2xl bg-white p-3 text-left ring-1 ring-black/5 transition hover:ring-[#087A4A] disabled:opacity-50"
                  >
                    <div className="text-sm font-bold text-neutral-900">{s.name}</div>
                    <div className="text-xs text-neutral-500">{ROLES[s.role].label} · {s.employeeId}{s.active ? "" : " · switched off"}</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function PortalLoginPage() {
  const { portal } = useParams<{ portal: string }>();
  if (!PORTALS.includes(portal as StaffPortal)) notFound();
  return <Suspense><LoginForm portal={portal as StaffPortal} /></Suspense>;
}
