import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, KeyRound, Loader2, UserRound } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import {
  DEMO_WAREHOUSE,
  PIN_ROLES,
  PORTALS,
  PORTAL_IDS,
  ROLES,
  STAFF_PIN,
  findStaff,
  loginPath,
  safeNext,
  staffList,
  type StaffPortal,
} from "@/lib/staff";
import { isApiDataSource } from "@/lib/api/http";
import { useStaffSession, type ApiSignInResult } from "@/store/staffSession";
import { useHub } from "@/store/hub";
import { useStaffReady } from "@/store/staffBoot";

function PortalBackground({ name }: { name: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#03251B]" aria-hidden="true">
      <picture>
        <source media="(max-width: 767px)" srcSet={`/images/login/${name}-sm.webp`} />
        <img
          src={`/images/login/${name}.webp`}
          alt=""
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onLoad={() => setLoaded(true)}
          data-testid="login-bg-image"
          className={`h-full w-full object-cover object-center transition-opacity duration-500 motion-reduce:transition-none ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      </picture>
      <div className="absolute inset-0 bg-gradient-to-br from-[#03251B]/90 via-[#043628]/75 to-[#064E3B]/60" />
    </div>
  );
}

export function StaffLoginView({ portal }: { portal: StaffPortal }) {
  const info = PORTALS[portal];
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const ready = useStaffReady();
  const overrides = useStaffSession((s) => s.overrides);
  const notice = useStaffSession((s) => s.notice);
  const existing = useStaffSession((s) => s.sessions[portal]);
  const signIn = useStaffSession((s) => s.signIn);
  const signInApi = useStaffSession((s) => s.signInApi);
  const completeTotpApi = useStaffSession((s) => s.completeTotpApi);
  const pendingTotp = useStaffSession((s) => s.pendingTotp);
  const apiMode = isApiDataSource();
  const [totp, setTotp] = useState("");
  const clearNotice = useStaffSession((s) => s.clearNotice);

  const [employeeId, setEmployeeId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<{ text: string; portal?: StaffPortal } | null>(null);
  const [busy, setBusy] = useState(false);

  // Already signed in to this portal: go straight on.
  useEffect(() => {
    if (!ready || !existing || busy) return;
    const staff = findStaff(existing.employeeId, overrides);
    if (staff?.active && ROLES[staff.role].portal === portal) {
      navigate(safeNext(staff.role, next) ?? ROLES[staff.role].home, { replace: true });
    }
  }, [ready, existing, overrides, portal, next, navigate, busy]);

  const accounts = import.meta.env.DEV
    ? staffList(overrides).filter((s) => ROLES[s.role].portal === portal)
    : [];

  const finish = (res: ApiSignInResult) => {
    if (!res.ok) {
      setError({ text: res.error });
      setBusy(false);
      return;
    }
    if ("pending" in res) {
      setBusy(false);
      return;
    }
    useHub.getState().logSignIn(res.staff, "Signed in");
    navigate(res.redirect, { replace: true });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (apiMode) {
      setBusy(true);
      finish(
        pendingTotp && pendingTotp.portal === portal
          ? await completeTotpApi(totp.trim())
          : await signInApi(portal, employeeId, pin, next),
      );
      return;
    }
    const res = signIn(portal, employeeId, pin, next);
    if (!res.ok) {
      setError({ text: res.error, portal: res.portal });
      return;
    }
    setBusy(true);
    useHub.getState().logSignIn(res.staff, "Signed in");
    navigate(res.redirect, { replace: true });
  };

  // api mode: Tier 3 staff type a PIN, everyone else a password (the backend decides what is right).
  const isPinEmployee = (id: string) => {
    if (import.meta.env.DEV) {
      const typed = findStaff(id, overrides);
      if (typed) return PIN_ROLES.includes(typed.role);
    }
    return /^(WH-4[1-4]|DL-5)/i.test(id.trim());
  };
  const usesPin = !apiMode || !employeeId.trim() || isPinEmployee(employeeId);
  const askTotp = apiMode && pendingTotp?.portal === portal;

  const shownNotice = notice && notice.portal === portal ? notice.message : null;
  const showTeamPanel = import.meta.env.DEV;

  return (
    <div className="relative min-h-screen overflow-x-hidden px-4 py-8 sm:py-12" style={{ ["--portal" as string]: info.color }}>
      <PortalBackground name={portal} />
      <div className={`relative z-10 mx-auto w-full ${showTeamPanel ? "max-w-4xl" : "max-w-md"}`}>
        <div className="mb-6 flex items-center justify-between">
          <Logo light size="sm" variant="compact" href="/" />
          <Link to="/login" className="text-xs font-semibold text-white/90 hover:text-white underline-offset-2 hover:underline">
            Choose another portal
          </Link>
        </div>

        <div
          className={`grid overflow-hidden rounded-3xl border border-white/20 bg-white/95 shadow-2xl backdrop-blur-md ${
            showTeamPanel ? "md:grid-cols-[1fr_1.1fr]" : ""
          }`}
        >
          <div className="p-6 sm:p-8">
            <span
              className="inline-flex items-center rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-wider text-white"
              style={{ backgroundColor: info.color }}
            >
              {info.label} portal
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight text-gray-900">Sign in to {info.label}</h1>
            <p className="mt-1 text-sm text-gray-600">{info.tagline}</p>

            <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
              <label className="block">
                <span className="text-xs font-bold text-gray-700">Employee ID</span>
                <span className="relative mt-1 block">
                  <UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
                  <input
                    name="employeeId"
                    autoComplete="username"
                    autoCapitalize="characters"
                    spellCheck={false}
                    required
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="e.g. WH-401"
                    className="h-12 w-full rounded-xl border border-gray-300 pl-9 pr-3 text-sm font-semibold uppercase tracking-wide outline-none focus:border-[var(--portal)] focus:ring-2 focus:ring-[var(--portal)]/30"
                  />
                </span>
              </label>
              <label className="block">
                <span className="text-xs font-bold text-gray-700">{usesPin ? "PIN" : "Password"}</span>
                <span className="relative mt-1 block">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
                  <input
                    name="pin"
                    type="password"
                    inputMode={usesPin ? "numeric" : "text"}
                    pattern={usesPin ? "[0-9]*" : undefined}
                    maxLength={apiMode ? 128 : 4}
                    autoComplete="current-password"
                    required
                    disabled={askTotp}
                    value={pin}
                    onChange={(e) => setPin(apiMode && !usesPin ? e.target.value : e.target.value.replace(/\D/g, "").slice(0, apiMode ? 12 : 4))}
                    placeholder={usesPin ? (apiMode ? "Your PIN" : "4 digits") : "Your password"}
                    className="h-12 w-full rounded-xl border border-gray-300 pl-9 pr-3 text-sm font-semibold tracking-[0.4em] outline-none focus:border-[var(--portal)] focus:ring-2 focus:ring-[var(--portal)]/30"
                  />
                </span>
              </label>
              {askTotp && (
                <label className="block" data-testid="totp-step">
                  <span className="text-xs font-bold text-gray-700">
                    {pendingTotp?.setupRequired ? "Scan this code in your authenticator app, then enter the 6-digit code" : "Authenticator code"}
                  </span>
                  {pendingTotp?.setupRequired && pendingTotp.qrSvg && (
                    <span
                      className="my-2 block w-40 rounded-lg border border-gray-200 bg-white p-2 [&>svg]:h-auto [&>svg]:w-full"
                      aria-label="Authenticator QR code"
                      dangerouslySetInnerHTML={{ __html: pendingTotp.qrSvg }}
                    />
                  )}
                  <input
                    name="totp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    required
                    autoFocus
                    value={totp}
                    onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 8))}
                    placeholder="6-digit code"
                    className="mt-1 h-12 w-full rounded-xl border border-gray-300 px-3 text-sm font-semibold tracking-[0.3em] outline-none focus:border-[var(--portal)] focus:ring-2 focus:ring-[var(--portal)]/30"
                  />
                </label>
              )}
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-white transition active:scale-[0.99] disabled:opacity-70"
                style={{ backgroundColor: info.color }}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRight className="h-4 w-4" aria-hidden />}
                Sign in
              </button>

              <div aria-live="polite" className="min-h-[1.25rem]">
                {(error || shownNotice) && (
                  <p role="alert" data-testid="login-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
                    {error?.text ?? shownNotice}
                    {error?.portal && (
                      <>
                        {" "}
                        <Link to={loginPath(error.portal, undefined)} onClick={clearNotice} className="underline">
                          Go to the {PORTALS[error.portal].label} login
                        </Link>
                      </>
                    )}
                  </p>
                )}
              </div>
            </form>
          </div>

          {showTeamPanel && (
            <div className="border-t border-gray-200 p-6 sm:p-8 md:border-l md:border-t-0" style={{ backgroundColor: info.tint }}>
              <h2 className="text-sm font-black text-gray-900">{apiMode ? "Team accounts" : "Demo accounts"}</h2>
              <p className="mt-0.5 text-xs text-gray-600">
                {apiMode ? "Click one to fill in the employee ID." : `Click one to fill the form. Every PIN is ${STAFF_PIN}.`}
                {portal === "warehouse" && ` All staff work at ${DEMO_WAREHOUSE.name} (${DEMO_WAREHOUSE.id}).`}
              </p>
              <ul className="mt-4 space-y-2" data-testid="demo-accounts">
                {accounts.map((a) => (
                  <li key={a.employeeId}>
                    <button
                      type="button"
                      onClick={() => {
                        setEmployeeId(a.employeeId);
                        setPin(apiMode ? "" : STAFF_PIN);
                        setError(null);
                        clearNotice();
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-black/5 bg-white px-3 py-2.5 text-left transition hover:border-[var(--portal)]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-gray-900">{a.name}</span>
                        <span className="block truncate text-xs text-gray-600">{ROLES[a.role].label}</span>
                      </span>
                      <span className="flex flex-shrink-0 flex-col items-end">
                        <span className="font-mono text-xs font-bold text-gray-700">{a.employeeId}</span>
                        {!a.active && <span className="text-[10px] font-bold uppercase text-rose-600">Switched off</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PortalChooser({ unknown }: { unknown?: string }) {
  return (
    <div className="relative min-h-screen overflow-x-hidden px-4 py-10">
      <PortalBackground name="chooser" />
      <div className="relative z-10 mx-auto max-w-3xl">
        <Logo light size="sm" variant="compact" href="/" />
        <h1 className="mt-6 text-2xl font-black text-white">Choose your portal</h1>
        {unknown && <p className="mt-1 text-sm font-semibold text-rose-200">There is no portal called “{unknown}”.</p>}
        <p className="mt-1 text-sm text-white/85">Each portal has its own sign-in. Shoppers don&apos;t need one.</p>
        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {PORTAL_IDS.map((id) => {
            const p = PORTALS[id];
            return (
              <li key={id}>
                <Link
                  to={`/login/${id}`}
                  className="flex h-full items-start gap-3 rounded-2xl border border-white/25 bg-white/95 p-4 shadow-lg backdrop-blur-md transition hover:border-white hover:bg-white"
                >
                  <span className="mt-1 h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: p.color }} aria-hidden />
                  <span>
                    <span className="block text-sm font-black text-gray-900">{p.label}</span>
                    <span className="block text-xs text-gray-600">{p.tagline}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
