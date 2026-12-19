import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, KeyRound, Loader2, UserRound } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import {
  PIN_ROLES,
  PORTALS,
  PORTAL_IDS,
  ROLES,
  findStaff,
  loginPath,
  safeNext,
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
  const completePasswordChangeApi = useStaffSession((s) => s.completePasswordChangeApi);
  const completeTotpApi = useStaffSession((s) => s.completeTotpApi);
  const pendingTotp = useStaffSession((s) => s.pendingTotp);
  const pendingPasswordChange = useStaffSession((s) => s.pendingPasswordChange);
  const apiMode = isApiDataSource();
  const [totp, setTotp] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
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

  const finish = (res: ApiSignInResult) => {
    if (!res.ok) {
      setError({ text: res.error });
      setBusy(false);
      return;
    }
    if ("pending" in res || "passwordChange" in res) {
      setBusy(false);
      return;
    }
    useHub.getState().logSignIn(res.staff, "Signed in");
    navigate(res.redirect, { replace: true });
  };

  const askPasswordChange = apiMode && pendingPasswordChange?.portal === portal;
  const askTotp = apiMode && !askPasswordChange && pendingTotp?.portal === portal;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (apiMode) {
      if (askPasswordChange) {
        if (newSecret !== confirmSecret) {
          setError({ text: "New password/PIN and confirmation do not match." });
          return;
        }
        setBusy(true);
        finish(await completePasswordChangeApi(newSecret));
        return;
      }
      setBusy(true);
      finish(
        askTotp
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

  const shownNotice = notice && notice.portal === portal ? notice.message : null;

  return (
    <div className="relative min-h-screen overflow-x-hidden px-4 py-8 sm:py-12" style={{ ["--portal" as string]: info.color }}>
      <PortalBackground name={portal} />
      <div className="relative z-10 mx-auto w-full max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <Logo light size="sm" variant="compact" href="/" />
          <Link to="/login" className="text-xs font-semibold text-white/90 hover:text-white underline-offset-2 hover:underline">
            Choose another portal
          </Link>
        </div>

        <div className="grid overflow-hidden rounded-3xl border border-white/20 bg-white/95 shadow-2xl backdrop-blur-md">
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
                    <div className="my-2 space-y-2">
                      <span
                        className="block w-40 rounded-lg border border-gray-200 bg-white p-2 [&>svg]:h-auto [&>svg]:w-full"
                        aria-label="Authenticator QR code"
                        dangerouslySetInnerHTML={{ __html: pendingTotp.qrSvg }}
                      />
                      {pendingTotp.secretKey && (
                        <p className="text-[11px] text-gray-600">
                          Setup key:{" "}
                          <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono font-bold text-gray-900 select-all">
                            {pendingTotp.secretKey}
                          </code>
                        </p>
                      )}
                    </div>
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
              {askPasswordChange && pendingPasswordChange && (
                <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4" data-testid="password-change-step">
                  <p className="text-xs font-bold text-amber-950">
                    First login: set your own {pendingPasswordChange.tier === 3 ? "6-digit PIN" : "password"}
                  </p>
                  <p className="text-[11px] text-amber-900">
                    {pendingPasswordChange.tier === 3
                      ? "Must be 6 digits, not repeated or sequential, and different from your temporary PIN."
                      : `Must be at least ${pendingPasswordChange.tier === 1 ? 12 : 10} characters with letters and numbers, and different from your temporary password.`}
                  </p>
                  <label className="block">
                    <span className="text-xs font-bold text-gray-700">
                      New {pendingPasswordChange.tier === 3 ? "PIN" : "password"}
                    </span>
                    <input
                      name="newSecret"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={newSecret}
                      onChange={(e) => setNewSecret(e.target.value)}
                      className="mt-1 h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm font-semibold outline-none focus:border-[var(--portal)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-gray-700">
                      Confirm {pendingPasswordChange.tier === 3 ? "PIN" : "password"}
                    </span>
                    <input
                      name="confirmSecret"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmSecret}
                      onChange={(e) => setConfirmSecret(e.target.value)}
                      className="mt-1 h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm font-semibold outline-none focus:border-[var(--portal)]"
                    />
                  </label>
                </div>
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
