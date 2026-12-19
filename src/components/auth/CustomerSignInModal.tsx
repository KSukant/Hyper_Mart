import React, { useEffect, useRef, useState } from "react";
import { X, Phone, ShieldCheck, ArrowRight, Loader2, AlertCircle } from "lucide-react";
import { useAuth, useMember } from "@/store";
import { useSignInModal } from "@/store/signInModal";
import { sendCustomerOtp, updateCustomerProfileApi, verifyCustomerOtp } from "@/lib/api/auth";
import { isApiDataSource } from "@/lib/api/http";
import { demoCustomers } from "@/data/customers";
import { toast } from "@/components/ui/primitives";

const VALID_IN_PHONE = /^[6-9]\d{9}$/;

function formatRateLimitError(message: string, retryAfterSec?: number): string {
  if (retryAfterSec && retryAfterSec > 0) {
    return `${message} Please wait ${retryAfterSec}s before trying again.`;
  }
  return message;
}

export function CustomerSignInModal() {
  const { open, reason, closeSignInModal, consumePendingAction } = useSignInModal();
  const signIn = useAuth((s) => s.signIn);
  const apiMode = isApiDataSource();

  const [step, setStep] = useState<"phone" | "otp" | "profile">("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [maskedPhone, setMaskedPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const phoneInputRef = useRef<HTMLInputElement>(null);
  const otpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setStep("phone");
      setOtp("");
      setFullName("");
      setEmail("");
      setAcceptTerms(false);
      setError(null);
      setBusy(false);
      return;
    }
    const t = setTimeout(() => phoneInputRef.current?.focus(), 40);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (open && step === "otp") {
      const t = setTimeout(() => otpInputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [open, step]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeSignInModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeSignInModal]);

  if (!open) return null;

  const normalizedPhone = phone.replace(/\D/g, "").slice(-10);

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!VALID_IN_PHONE.test(normalizedPhone)) {
      setError("Enter a valid 10-digit Indian mobile number starting with 6–9.");
      return;
    }

    if (!apiMode) {
      const demo = demoCustomers.find((c) => c.phone.endsWith(normalizedPhone)) ?? demoCustomers[0];
      signIn(demo.id);
      const pending = consumePendingAction();
      closeSignInModal();
      toast(`Signed in as ${demo.name}`);
      if (pending) await pending();
      return;
    }

    setBusy(true);
    try {
      const res = await sendCustomerOtp(normalizedPhone);
      if (!res.ok) {
        setError(
          res.error.status === 429
            ? formatRateLimitError(
                res.error.message || "Too many OTP requests.",
                (res.error.details as { retryAfterSec?: number } | undefined)?.retryAfterSec
              )
            : res.error.message || "Could not send OTP."
        );
        return;
      }
      setMaskedPhone(res.data.maskedPhone || normalizedPhone);
      setStep("otp");
      setResendCooldown(30);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanOtp = otp.replace(/\D/g, "");
    if (cleanOtp.length !== 6) {
      setError("Enter the 6-digit verification code.");
      return;
    }

    setBusy(true);
    try {
      const res = await verifyCustomerOtp(normalizedPhone, cleanOtp);
      if (!res.ok) {
        setError(
          res.error.status === 429
            ? formatRateLimitError(
                res.error.message || "Too many attempts.",
                (res.error.details as { retryAfterSec?: number } | undefined)?.retryAfterSec
              )
            : res.error.message || "Invalid or expired OTP."
        );
        return;
      }
      const profile = res.data;
      useMember.setState({ isMember: profile.isMember });
      signIn(profile.customerCode, profile);
      if (profile.profileCompleted === false) {
        setFullName(profile.name.startsWith("Customer ") ? "" : profile.name);
        setEmail(profile.email ?? "");
        setAcceptTerms(Boolean(profile.termsAcceptedAt));
        setStep("profile");
        return;
      }
      const pending = consumePendingAction();
      closeSignInModal();
      toast(`Welcome, ${profile.name.split(" ")[0]}!`);
      if (pending) await pending();
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanedName = fullName.trim();
    if (cleanedName.length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }
    if (!acceptTerms) {
      setError("Please accept the Terms of Service and Privacy Policy to continue.");
      return;
    }
    setBusy(true);
    try {
      const res = await updateCustomerProfileApi({
        fullName: cleanedName,
        email: email.trim() || null,
        acceptTerms,
      });
      if (!res.ok) {
        setError(res.error.message || "Could not save profile.");
        return;
      }
      useAuth.getState().setCustomer(res.data);
      const pending = consumePendingAction();
      closeSignInModal();
      toast(`Welcome, ${res.data.name.split(" ")[0]}!`);
      if (pending) await pending();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-signin-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSignInModal();
      }}
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-line bg-white shadow-2xl">
        <button
          type="button"
          onClick={closeSignInModal}
          aria-label="Close sign-in dialog"
          className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-bg hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="bg-gradient-to-br from-[#083D25] to-[#0B5132] px-6 py-5 text-white">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#C5E84F]">
            HyperMart Account
          </p>
          <h2 id="customer-signin-title" className="mt-1 font-display text-xl font-black">
            {step === "phone"
              ? "Sign in or create account"
              : step === "otp"
                ? "Verify your mobile"
                : "Create your account"}
          </h2>
          <p className="mt-1 text-xs text-white/80">
            {reason || "Sign in with your mobile number to save your cart, addresses, and orders."}
          </p>
        </div>

        <div className="p-6">
          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {step === "phone" ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label htmlFor="signin-phone" className="block text-xs font-bold text-ink">
                  Mobile number
                </label>
                <div className="mt-1.5 flex items-center rounded-xl border border-line bg-bg/40 px-3 focus-within:border-primary focus-within:bg-white focus-within:ring-2 focus-within:ring-primary/15">
                  <Phone className="h-4 w-4 shrink-0 text-muted" />
                  <span className="ml-2 text-xs font-bold text-muted">+91</span>
                  <input
                    ref={phoneInputRef}
                    id="signin-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    maxLength={10}
                    placeholder="98400 00001"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    className="w-full bg-transparent px-2.5 py-3 text-sm font-semibold text-ink outline-none placeholder:text-muted/60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-primary-dark disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                <span>{apiMode ? "Send OTP" : "Continue"}</span>
              </button>

              {!apiMode && (
                <button
                  type="button"
                  onClick={async () => {
                    const demo = demoCustomers[0];
                    signIn(demo.id);
                    const pending = consumePendingAction();
                    closeSignInModal();
                    toast(`Signed in as ${demo.name} (Demo)`);
                    if (pending) await pending();
                  }}
                  className="w-full rounded-xl border border-line py-2.5 text-xs font-bold text-ink transition hover:bg-bg"
                >
                  Quick Demo Sign-in (Priya Raman)
                </button>
              )}
            </form>
          ) : step === "otp" ? (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <p className="text-xs text-muted">
                Enter the 6-digit code sent to <strong className="text-ink">+91 {maskedPhone}</strong>.
              </p>

              <div>
                <label htmlFor="signin-otp" className="block text-xs font-bold text-ink">
                  6-digit OTP
                </label>
                <div className="mt-1.5 flex items-center rounded-xl border border-line bg-bg/40 px-3 focus-within:border-primary focus-within:bg-white focus-within:ring-2 focus-within:ring-primary/15">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
                  <input
                    ref={otpInputRef}
                    id="signin-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="w-full bg-transparent px-2.5 py-3 text-sm font-bold tracking-[0.25em] text-ink outline-none placeholder:tracking-normal placeholder:font-normal placeholder:text-muted/60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-primary-dark disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                <span>Verify &amp; Sign in</span>
              </button>

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setStep("phone");
                    setOtp("");
                    setError(null);
                  }}
                  className="font-bold text-muted hover:text-ink"
                >
                  Change number
                </button>
                <button
                  type="button"
                  disabled={busy || resendCooldown > 0}
                  onClick={() => void handleSendOtp()}
                  className="font-bold text-primary hover:underline disabled:opacity-50"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend OTP"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCompleteProfile} className="space-y-4">
              <div>
                <label htmlFor="signup-fullname" className="block text-xs font-bold text-ink">
                  Full name <span className="text-red-600">*</span>
                </label>
                <input
                  id="signup-fullname"
                  type="text"
                  required
                  minLength={2}
                  maxLength={160}
                  placeholder="Enter your full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-bg/40 px-3.5 py-2.5 text-sm font-semibold text-ink outline-none focus:border-primary focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor="signup-email" className="block text-xs font-bold text-ink">
                  Email address <span className="text-muted font-normal">(optional)</span>
                </label>
                <input
                  id="signup-email"
                  type="email"
                  maxLength={255}
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-bg/40 px-3.5 py-2.5 text-sm font-semibold text-ink outline-none focus:border-primary focus:bg-white"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-ink cursor-pointer">
                <input
                  id="signup-terms"
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <span>
                  I accept HyperMart&apos;s Terms of Service and Privacy Policy.
                </span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-primary-dark disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                <span>Save &amp; Continue</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
