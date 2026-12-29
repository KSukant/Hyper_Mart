import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  Minus,
  PhoneCall,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  UserPlus,
} from "lucide-react";
import {
  createPhoneCustomerApi,
  createPhoneSessionApi,
  lookupPhoneCustomerApi,
  patchPhoneSessionApi,
  revealPhoneCustomerApi,
  sameAsLastPhoneSessionApi,
  searchPhoneProductsApi,
  sendPhoneOrderOtpApi,
  verifyPhoneOrderOtpApi,
  type PhoneCustomerLookup,
  type PhoneOrderSession,
  type PhoneProductSearchItem,
  type SendPhoneOtpResponse,
  type VerifyPhoneOtpResponse,
} from "@/lib/api/phoneOrders";
import { ApiError } from "@/lib/api/http";
import { fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { addDays, formatINR, isoDay } from "@/lib/format";
import type { DeliverySlot } from "@/types";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

type Step = 1 | 2 | 3 | 4;

const STEPS: { id: Step; label: string; hint: string }[] = [
  { id: 1, label: "Customer", hint: "Lookup by phone or create" },
  { id: 2, label: "Items", hint: "Search & add SKUs" },
  { id: 3, label: "Address & slot", hint: "Delivery address & window" },
  { id: 4, label: "Review & confirm", hint: "Payment & customer OTP" },
];

const SUBSTITUTION_OPTIONS = [
  { value: "remove_refund", label: "Remove & refund if unavailable (default)" },
  { value: "seller_pick", label: "Allow similar brand/size replacement" },
  { value: "call_me", label: "Call customer before substituting" },
];

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function NewPhoneOrderPage() {
  const [step, setStep] = useState<Step>(1);
  const [callSeconds, setCallSeconds] = useState(0);

  // Step 1: Customer lookup / creation
  const [phoneInput, setPhoneInput] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [customer, setCustomer] = useState<PhoneCustomerLookup | null>(null);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newLine1, setNewLine1] = useState("");
  const [newArea, setNewArea] = useState("");
  const [newPincode, setNewPincode] = useState("641004");
  const [newLandmark, setNewLandmark] = useState("");
  const [newAddrLabel, setNewAddrLabel] = useState("Home");

  // Audited PII reveal
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealReason, setRevealReason] = useState("");
  const [revealedInfo, setRevealedInfo] = useState<string | null>(null);

  // Session state
  const [session, setSession] = useState<PhoneOrderSession | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [slots, setSlots] = useState<DeliverySlot[]>([]);
  const [slotDate] = useState<string>(() => isoDay(addDays(new Date(), 1)));

  // Step 2: Product search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PhoneProductSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  // Step 4: Review & OTP
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [otpSent, setOtpSent] = useState<SendPhoneOtpResponse | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [placedResult, setPlacedResult] = useState<VerifyPhoneOtpResponse | null>(null);

  const phoneInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Call timer
  useEffect(() => {
    if (placedResult) return;
    const t = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [placedResult]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  // Focus management per step
  useEffect(() => {
    if (step === 1) phoneInputRef.current?.focus();
    if (step === 2) searchInputRef.current?.focus();
  }, [step]);

  // Load delivery slots on Step 3
  useEffect(() => {
    if (step !== 3 || !customer) return;
    const addr =
      customer.addresses?.find((a) => a.id === session?.addressId) ??
      customer.addresses?.[0];
    const pincode = addr?.pincode || "641004";
    void fetchDeliverySlotsApi(pincode, slotDate).then((res) => {
      if (res.ok) setSlots(res.data);
    });
  }, [step, customer, session?.addressId, slotDate]);

  // Debounced product search
  useEffect(() => {
    if (step !== 2) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const handle = window.setTimeout(async () => {
      setSearching(true);
      const res = await searchPhoneProductsApi(q);
      setSearching(false);
      if (res.ok) {
        setSearchResults(res.data.items);
        setHighlightIdx(0);
      }
    }, 200);
    return () => window.clearTimeout(handle);
  }, [searchQuery, step]);

  const resetCall = () => {
    setStep(1);
    setCallSeconds(0);
    setPhoneInput("");
    setLookupError(null);
    setCustomer(null);
    setRevealedInfo(null);
    setRevealOpen(false);
    setRevealReason("");
    setSession(null);
    setSearchQuery("");
    setSearchResults([]);
    setDuplicateConfirmed(false);
    setOtpSent(null);
    setOtpDigits(["", "", "", "", "", ""]);
    setOtpError(null);
    setPlacedResult(null);
  };

  const handleLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = phoneInput.trim();
    if (!cleaned) {
      setLookupError("Enter a 10-digit Indian mobile number.");
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    setRevealedInfo(null);
    const res = await lookupPhoneCustomerApi(cleaned);
    setLookupLoading(false);
    if (!res.ok) {
      setLookupError(res.error.message || "Could not look up customer.");
      return;
    }
    setCustomer(res.data);
  };

  const startSessionForCustomer = async (custId: string) => {
    setSessionBusy(true);
    const res = await createPhoneSessionApi(custId);
    setSessionBusy(false);
    if (!res.ok) {
      toast(res.error.message || "Could not start phone order session", "error");
      return;
    }
    setSession(res.data);
    setStep(2);
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newLine1.trim() || !newArea.trim() || !newPincode.trim()) {
      setLookupError("Name, address line 1, area, and pincode are required.");
      return;
    }
    setCreatingCustomer(true);
    setLookupError(null);
    const res = await createPhoneCustomerApi({
      phone: phoneInput.trim(),
      name: newName.trim(),
      email: newEmail.trim() || undefined,
      address: {
        line1: newLine1.trim(),
        area: newArea.trim(),
        pincode: newPincode.trim(),
        landmark: newLandmark.trim() || undefined,
        label: newAddrLabel.trim() || "Home",
      },
    });
    setCreatingCustomer(false);
    if (!res.ok) {
      setLookupError(res.error.message || "Could not create customer.");
      return;
    }
    setCustomer(res.data);
    if (res.data.id) {
      await startSessionForCustomer(res.data.id);
    }
  };

  const handleReveal = async () => {
    if (!customer?.id || !revealReason.trim()) return;
    const res = await revealPhoneCustomerApi(customer.id, "all", revealReason.trim());
    if (!res.ok) {
      toast(res.error.message || "Could not reveal details", "error");
      return;
    }
    setRevealedInfo(JSON.stringify(res.data.value));
    setRevealOpen(false);
    toast("Customer details revealed (audited)", "info");
  };

  const patchItems = useCallback(
    async (nextItems: { skuCode: string; qty: number }[]) => {
      if (!session) return;
      setSessionBusy(true);
      const res = await patchPhoneSessionApi(session.sessionCode, { items: nextItems });
      setSessionBusy(false);
      if (!res.ok) {
        toast(res.error.message || "Could not update cart", "error");
        return;
      }
      setSession(res.data);
    },
    [session]
  );

  const addProductToCart = async (item: PhoneProductSearchItem) => {
    if (!session) return;
    const existing = session.items.find(
      (l) => (l.skuCode && l.skuCode === item.skuCode) || l.skuId === item.skuId
    );
    const nextItems = existing
      ? session.items.map((l) => {
          const code = l.skuCode || l.skuId;
          return (l.skuCode && l.skuCode === item.skuCode) || l.skuId === item.skuId
            ? { skuCode: code, qty: l.qty + 1 }
            : { skuCode: code, qty: l.qty };
        })
      : [
          ...session.items.map((l) => ({ skuCode: l.skuCode || l.skuId, qty: l.qty })),
          { skuCode: item.skuCode, qty: 1 },
        ];
    await patchItems(nextItems);
    toast(`Added ${item.name}`, "success");
    searchInputRef.current?.focus();
  };

  const handleSearchKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!searchResults.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(searchResults.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = searchResults[highlightIdx];
      if (chosen && chosen.stockAvailable > 0) {
        await addProductToCart(chosen);
      }
    }
  };

  const handleSameAsLast = async () => {
    if (!session) return;
    setSessionBusy(true);
    const res = await sameAsLastPhoneSessionApi(session.sessionCode);
    setSessionBusy(false);
    if (!res.ok) {
      toast(res.error.message || "Could not load last order", "error");
      return;
    }
    setSession(res.data);
    toast("Loaded items from last order", "success");
  };

  const returnPolicyLines = useMemo(() => {
    const ackSource = session?.ackLines?.length
      ? session.ackLines
      : session?.ackRequired
      ? session.returnRules ?? []
      : [];
    if (ackSource.length > 0) {
      return ackSource.map((r) => ({
        key: r.lineId,
        name: r.name || "Item",
        text: r.summary,
      }));
    }
    return (session?.items ?? [])
      .filter((l) => Boolean(l.returnPolicyText))
      .map((l) => ({
        key: l.skuId,
        name: l.name,
        text: l.returnPolicyText || "",
      }));
  }, [session?.ackLines, session?.ackRequired, session?.returnRules, session?.items]);

  const incompatibleLines = useMemo(() => {
    const fromCompat = Object.entries(session?.compat ?? {})
      .filter(([, v]) => v.status === "not_compatible")
      .map(([skuKey, v]) => {
        const item = session?.items.find((i) => i.skuCode === skuKey || i.skuId === skuKey);
        return {
          key: skuKey,
          name: item?.name || skuKey,
          note: v.note,
        };
      });
    if (fromCompat.length > 0) return fromCompat;
    return (session?.items ?? [])
      .filter((l) => l.compatStatus === "not_compatible")
      .map((l) => ({
        key: l.skuCode || l.skuId,
        name: l.name,
        note: l.compatNote ?? null,
      }));
  }, [session?.compat, session?.items]);

  const allReturnRulesAcked =
    returnPolicyLines.length === 0 ||
    Boolean(session?.returnRulesAcked) ||
    returnPolicyLines.every((l) => session?.returnRulesAckLines?.includes(l.key));

  const allCompatAcked =
    incompatibleLines.length === 0 ||
    incompatibleLines.every((l) => session?.compatAckSkus?.includes(l.key));

  const toggleReturnRuleAck = async (skuId: string, checked: boolean) => {
    if (!session) return;
    const current = new Set(session.returnRulesAckLines ?? []);
    if (checked) current.add(skuId);
    else current.delete(skuId);
    const nextLines = Array.from(current);
    setSession((prev) => (prev ? { ...prev, returnRulesAckLines: nextLines, returnRulesAcked: checked } : prev));
    const res = await patchPhoneSessionApi(session.sessionCode, {
      returnRulesAckLines: nextLines,
    });
    if (res.ok) setSession(res.data);
  };

  const toggleCompatAck = async (skuId: string, checked: boolean) => {
    if (!session) return;
    const current = new Set(session.compatAckSkus ?? []);
    if (checked) current.add(skuId);
    else current.delete(skuId);
    const nextSkus = Array.from(current);
    setSession((prev) => (prev ? { ...prev, compatAckSkus: nextSkus } : prev));
    const res = await patchPhoneSessionApi(session.sessionCode, {
      compatAckSkus: nextSkus,
    });
    if (res.ok) setSession(res.data);
  };

  const handleSendOtp = async () => {
    if (!session) return;
    setOtpBusy(true);
    setOtpError(null);
    if (session.duplicateWarning && duplicateConfirmed) {
      await patchPhoneSessionApi(session.sessionCode, {
        verbalNotes: { ...(session.verbalNotes ?? {}), duplicateConfirmed: true },
      });
    }
    const res = await sendPhoneOrderOtpApi(session.sessionCode);
    setOtpBusy(false);
    if (!res.ok) {
      setOtpError(res.error.message || "Could not send confirmation code.");
      return;
    }
    setOtpSent(res.data);
    setOtpDigits(["", "", "", "", "", ""]);
    setResendCooldown(res.data.resendAfter || 30);
    window.setTimeout(() => otpRefs.current[0]?.focus(), 50);
  };

  const handleOtpDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, "");
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split("");
      const next = [...otpDigits];
      chars.forEach((c, offset) => {
        if (idx + offset < 6) next[idx + offset] = c;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(5, idx + chars.length);
      otpRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = clean;
    setOtpDigits(next);
    if (clean && idx < 5) {
      otpRefs.current[idx + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    } else if (e.key === "Enter" && otpDigits.join("").length === 6) {
      void handleVerifyOtp();
    }
  };

  const handleVerifyOtp = async () => {
    if (!session) return;
    const code = otpDigits.join("");
    if (code.length !== 6) {
      setOtpError("Enter the 6-digit confirmation code.");
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    const quoteVersion = otpSent?.quoteVersion ?? session.quoteVersion;
    const res = await verifyPhoneOrderOtpApi(session.sessionCode, code, quoteVersion);
    setOtpBusy(false);
    if (!res.ok) {
      const status = res.error instanceof ApiError ? res.error.status : res.error.status;
      if (status === 409 || res.error.code === "QUOTE_CHANGED") {
        setOtpSent(null);
        setOtpError("Price or stock changed while waiting for the code. Please review the updated total and send a new code.");
        const refreshed = await patchPhoneSessionApi(session.sessionCode, {});
        if (refreshed.ok) setSession(refreshed.data);
        return;
      }
      setOtpError(res.error.message || "Invalid confirmation code.");
      return;
    }
    setPlacedResult(res.data);
    toast(`Order ${res.data.orderCode} placed`, "success");
  };

  const smsBlocked = Boolean(session && session.smsConfigured === false && !session.customerHasEmail);

  return (
    <div className="min-h-screen bg-[#FAF8F2] text-[#111827] p-4 md:p-6">
      {/* Top Bar */}
      <div className="max-w-7xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-4 bg-white border border-[#E5E7EB] rounded-2xl px-5 py-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#EAF7EF] text-[#073922] grid place-items-center">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-[#073922]">New Phone Order</h1>
            <p className="text-xs text-[#6B7280]">Fast on-call order desk · Coimbatore (wh-cbe-01)</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#EAF7EF] text-[#073922] font-mono text-sm font-bold"
            aria-label="Active call timer"
          >
            <Clock className="w-4 h-4 text-[#0B5132]" />
            <span>{formatTimer(callSeconds)}</span>
          </div>
          <Link
            to="/portal/phone-orders"
            className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            My phone orders
          </Link>
          <button
            type="button"
            onClick={resetCall}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            New call
          </button>
        </div>
      </div>

      {/* Main 3-column grid: Left rail + Active step + Sticky Bill */}
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 4-step Left Rail */}
        <aside className="lg:col-span-3 bg-white border border-[#E5E7EB] rounded-2xl p-4 space-y-2 shadow-sm">
          <p className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
            Order Steps
          </p>
          {STEPS.map((s) => {
            const isCurrent = step === s.id;
            const isDone = step > s.id || Boolean(placedResult);
            const canClick =
              !placedResult &&
              (s.id === 1 || (s.id === 2 && Boolean(session)) || (s.id >= 3 && Boolean(session?.items.length)));

            return (
              <button
                key={s.id}
                type="button"
                disabled={!canClick}
                onClick={() => canClick && setStep(s.id)}
                className={cn(
                  "w-full min-h-[52px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition cursor-pointer",
                  isCurrent
                    ? "bg-[#073922] text-white shadow-sm"
                    : isDone
                    ? "bg-[#EAF7EF] text-[#073922] hover:bg-[#DDF2E5]"
                    : "text-[#6B7280] opacity-60 cursor-not-allowed"
                )}
              >
                <span
                  className={cn(
                    "w-7 h-7 rounded-full grid place-items-center text-xs font-extrabold shrink-0",
                    isCurrent
                      ? "bg-[#C6F04A] text-[#073922]"
                      : isDone
                      ? "bg-[#0B5132] text-white"
                      : "bg-[#E5E7EB] text-[#4B5563]"
                  )}
                >
                  {isDone && !isCurrent ? <Check className="w-4 h-4" /> : s.id}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">{s.label}</div>
                  <div className={cn("text-[11px] truncate", isCurrent ? "text-emerald-100" : "text-[#6B7280]")}>
                    {s.hint}
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Center Main Step Content */}
        <main className="lg:col-span-6 bg-white border border-[#E5E7EB] rounded-2xl p-6 shadow-sm space-y-6">
          {placedResult ? (
            <div className="text-center py-6 space-y-5">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#EAF7EF] text-[#0B5132] grid place-items-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div>
                <h2 className="text-2xl font-extrabold text-[#073922]">
                  Order {placedResult.orderCode} placed
                </h2>
                <p className="text-sm text-[#4B5563] mt-1">
                  Status: <strong className="uppercase">{placedResult.status.replace(/_/g, " ")}</strong>
                </p>
              </div>

              {placedResult.paymentLink && (
                <div className="max-w-md mx-auto rounded-2xl border border-[#C6F04A] bg-[#FAF8F2] p-4 text-left space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#0B5132]">
                    Payment link sent
                  </div>
                  <p className="text-sm font-semibold text-[#111827]">
                    Sent to {otpSent?.sentTo || customer?.phoneMasked} · expires{" "}
                    {new Date(placedResult.paymentLink.expiresAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                  <p className="text-xs text-[#6B7280]">
                    Amount due: <strong>{formatINR(placedResult.paymentLink.amountPaise / 100)}</strong> (
                    {placedResult.paymentLink.purpose === "cod_advance" ? "20% COD advance" : "Full payment"})
                  </p>
                  <div className="pt-1">
                    <Link
                      to={placedResult.paymentLink.payPath}
                      target="_blank"
                      className="text-xs font-bold text-[#0B5132] underline"
                    >
                      Open payment link ({placedResult.paymentLink.payPath})
                    </Link>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={resetCall}
                  className="min-h-[44px] px-5 rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] cursor-pointer"
                >
                  New order
                </button>
                <Link
                  to="/portal/phone-orders"
                  className="min-h-[44px] inline-flex items-center px-5 rounded-xl border border-[#D1D5DB] font-bold text-sm text-[#111827] hover:bg-[#F3F4F6]"
                >
                  View in My phone orders
                </Link>
              </div>
            </div>
          ) : (
            <>
              {/* STEP 1: CUSTOMER */}
              {step === 1 && (
                <section aria-label="Customer lookup" className="space-y-5">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#073922]">1. Find customer by phone</h2>
                    <p className="text-xs text-[#6B7280]">
                      Enter the caller&apos;s mobile number. Only masked summary details are shown initially.
                    </p>
                  </div>

                  <form onSubmit={handleLookup} className="flex flex-col sm:flex-row gap-3">
                    <input
                      ref={phoneInputRef}
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="+91 98765 43210"
                      aria-label="Customer phone number"
                      className="flex-1 min-h-[48px] px-4 rounded-xl border border-[#D1D5DB] text-base font-semibold focus:outline-none focus:ring-2 focus:ring-[#0B5132]"
                    />
                    <button
                      type="submit"
                      disabled={lookupLoading}
                      className="min-h-[48px] px-6 rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-50 cursor-pointer"
                    >
                      {lookupLoading ? "Searching..." : "Look up"}
                    </button>
                  </form>

                  {lookupError && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm">
                      {lookupError}
                    </div>
                  )}

                  {customer && customer.found && (
                    <div className="rounded-2xl border border-[#D1D5DB] bg-[#FAF8F2] p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-lg font-extrabold text-[#073922]">
                              {customer.firstName || customer.name}
                            </span>
                            <span
                              className={cn(
                                "px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase",
                                customer.codTrustLevel === "risky"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-[#EAF7EF] text-[#0B5132]"
                              )}
                            >
                              COD: {customer.codTrustLevel || "new"}
                            </span>
                          </div>
                          <p className="text-xs text-[#6B7280] mt-0.5">
                            Phone: {customer.phoneMasked} · Email: {customer.hasEmail ? "On file" : "None"}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setRevealOpen((v) => !v)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#D1D5DB] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Reveal PII
                        </button>
                      </div>

                      {revealOpen && (
                        <div className="p-3 rounded-xl bg-white border border-[#E5E7EB] space-y-2">
                          <label className="block text-xs font-semibold text-[#374151]">
                            Reason for revealing full customer details (logged in audit):
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={revealReason}
                              onChange={(e) => setRevealReason(e.target.value)}
                              placeholder="e.g. Confirming landmark on call"
                              className="flex-1 min-h-[44px] px-3 rounded-lg border border-[#D1D5DB] text-sm"
                            />
                            <button
                              type="button"
                              onClick={handleReveal}
                              className="min-h-[44px] px-4 rounded-lg bg-[#073922] text-white text-xs font-bold cursor-pointer"
                            >
                              Reveal
                            </button>
                          </div>
                        </div>
                      )}

                      {revealedInfo && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 font-mono break-all">
                          {revealedInfo}
                        </div>
                      )}

                      {customer.openOrder?.addWindowOpen && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            Open order <strong>{customer.openOrder.orderCode}</strong> is still within its add-items window.
                          </span>
                        </div>
                      )}

                      {customer.recentOrderHint && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                          Recent order <strong>{customer.recentOrderHint.orderCode}</strong> placed{" "}
                          {customer.recentOrderHint.minutesAgo} min ago.
                        </div>
                      )}

                      {customer.lastOrder && (
                        <div className="p-3 rounded-xl bg-white border border-[#E5E7EB] text-xs space-y-1">
                          <div className="font-bold text-[#073922]">
                            Last order ({customer.lastOrder.orderCode}) · {customer.lastOrder.itemCount} items
                          </div>
                          <div className="text-[#4B5563]">
                            {customer.lastOrder.items.map((i) => `${i.name} × ${i.qty}`).join(", ")}
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={sessionBusy}
                        onClick={() => customer.id && startSessionForCustomer(customer.id)}
                        className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-50 cursor-pointer"
                      >
                        {sessionBusy ? "Starting order..." : "Start phone order"}
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {customer && !customer.found && (
                    <form onSubmit={handleCreateCustomer} className="rounded-2xl border border-[#D1D5DB] bg-[#FAF8F2] p-5 space-y-4">
                      <div className="flex items-center gap-2 text-[#073922] font-extrabold text-base">
                        <UserPlus className="w-5 h-5" />
                        <span>New customer — quick profile</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Full name *</label>
                          <input
                            type="text"
                            required
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Email (optional)</label>
                          <input
                            type="email"
                            value={newEmail}
                            onChange={(e) => setNewEmail(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-[#374151] mb-1">Address line 1 *</label>
                          <input
                            type="text"
                            required
                            value={newLine1}
                            onChange={(e) => setNewLine1(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Area *</label>
                          <input
                            type="text"
                            required
                            value={newArea}
                            onChange={(e) => setNewArea(e.target.value)}
                            placeholder="Peelamedu"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Pincode *</label>
                          <input
                            type="text"
                            required
                            value={newPincode}
                            onChange={(e) => setNewPincode(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Landmark</label>
                          <input
                            type="text"
                            value={newLandmark}
                            onChange={(e) => setNewLandmark(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#374151] mb-1">Label</label>
                          <input
                            type="text"
                            value={newAddrLabel}
                            onChange={(e) => setNewAddrLabel(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={creatingCustomer}
                        className="w-full min-h-[48px] rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-50 cursor-pointer"
                      >
                        {creatingCustomer ? "Creating customer..." : "Create customer & start order"}
                      </button>
                    </form>
                  )}
                </section>
              )}

              {/* STEP 2: ITEMS */}
              {step === 2 && session && (
                <section aria-label="Add items" className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-extrabold text-[#073922]">2. Add items</h2>
                      <p className="text-xs text-[#6B7280]">Use Arrow keys + Enter to add quickly while on call.</p>
                    </div>
                    {customer?.lastOrder && (
                      <button
                        type="button"
                        disabled={sessionBusy}
                        onClick={handleSameAsLast}
                        className="min-h-[44px] px-4 rounded-xl bg-[#EAF7EF] text-[#073922] border border-[#0B5132]/20 text-xs font-bold hover:bg-[#DDF2E5] cursor-pointer"
                      >
                        Same as last order
                      </button>
                    )}
                  </div>

                  {/* Product Search */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Search products by name or SKU (Enter to add)..."
                      aria-label="Search products"
                      className="w-full min-h-[48px] pl-10 pr-4 rounded-xl border border-[#D1D5DB] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B5132]"
                    />
                  </div>

                  {searching && <div className="text-xs text-[#6B7280]">Searching catalogue...</div>}

                  {searchResults.length > 0 && (
                    <div className="border border-[#E5E7EB] rounded-xl divide-y divide-[#F3F4F6] max-h-64 overflow-y-auto">
                      {searchResults.map((item, idx) => (
                        <div
                          key={item.skuId}
                          className={cn(
                            "flex items-center justify-between gap-3 px-3 py-2.5",
                            idx === highlightIdx ? "bg-[#EAF7EF]" : "bg-white"
                          )}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#111827] truncate">
                              {item.name} {item.variantLabel ? `· ${item.variantLabel}` : ""}
                            </div>
                            <div className="text-xs text-[#6B7280]">
                              {formatINR(item.pricePaise / 100)} · Stock: {item.stockAvailable}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={item.stockAvailable <= 0 || sessionBusy}
                            onClick={() => addProductToCart(item)}
                            className="min-h-[44px] px-4 rounded-xl bg-[#073922] text-white text-xs font-bold hover:bg-[#0B5132] disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            {item.stockAvailable > 0 ? "+ Add" : "Out"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Cart Lines */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                      Order items ({session.items.length})
                    </h3>
                    {session.items.length === 0 ? (
                      <div className="p-6 rounded-xl border border-dashed border-[#D1D5DB] text-center text-sm text-[#6B7280]">
                        No items added yet. Search above or click &ldquo;Same as last order&rdquo;.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F3F4F6] border border-[#E5E7EB] rounded-xl">
                        {session.items.map((line) => {
                          const qLine = session.quote?.lines?.find(
                            (ql) => (ql.skuCode && ql.skuCode === line.skuCode) || ql.skuId === line.skuId
                          );
                          const unitP = line.unitPricePaise ?? qLine?.unitFinalPricePaise ?? qLine?.unitPricePaise ?? 0;
                          const lineP = line.lineTotalPaise ?? qLine?.lineTotalPaise ?? unitP * line.qty;
                          return (
                          <div key={line.skuId} className="p-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-[#111827] truncate">
                                {line.name} {line.variantLabel ? `· ${line.variantLabel}` : ""}
                              </div>
                              <div className="text-xs text-[#6B7280]">
                                {formatINR(unitP / 100)} each · Line:{" "}
                                <strong className="text-[#073922]">{formatINR(lineP / 100)}</strong>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Decrease quantity of ${line.name}`}
                                onClick={() =>
                                  patchItems(
                                    line.qty <= 1
                                      ? session.items
                                          .filter((l) => l.skuId !== line.skuId)
                                          .map((l) => ({ skuCode: l.skuCode || l.skuId, qty: l.qty }))
                                      : session.items.map((l) =>
                                          l.skuId === line.skuId
                                            ? { skuCode: l.skuCode || l.skuId, qty: l.qty - 1 }
                                            : { skuCode: l.skuCode || l.skuId, qty: l.qty }
                                        )
                                  )
                                }
                                className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border border-[#D1D5DB] hover:bg-[#F3F4F6] cursor-pointer"
                              >
                                {line.qty <= 1 ? <Trash2 className="w-4 h-4 text-rose-600" /> : <Minus className="w-4 h-4" />}
                              </button>
                              <span className="w-8 text-center text-sm font-bold">{line.qty}</span>
                              <button
                                type="button"
                                aria-label={`Increase quantity of ${line.name}`}
                                onClick={() =>
                                  patchItems(
                                    session.items.map((l) =>
                                      l.skuId === line.skuId
                                        ? { skuCode: l.skuCode || l.skuId, qty: l.qty + 1 }
                                        : { skuCode: l.skuCode || l.skuId, qty: l.qty }
                                    )
                                  )
                                }
                                className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border border-[#D1D5DB] hover:bg-[#F3F4F6] cursor-pointer"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Substitution Preference */}
                  <div>
                    <label className="block text-xs font-bold text-[#374151] mb-1.5">
                      If an item goes out of stock (ask customer)
                    </label>
                    <select
                      value={session.substitutionPref || "remove_refund"}
                      onChange={async (e) => {
                        const res = await patchPhoneSessionApi(session.sessionCode, {
                          substitutionPref: e.target.value,
                        });
                        if (res.ok) setSession(res.data);
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] bg-white text-sm"
                    >
                      {SUBSTITUTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Return rules to read */}
                  {returnPolicyLines.length > 0 && (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
                        Read return rule to customer
                      </div>
                      {returnPolicyLines.map((line) => (
                        <label key={line.key} className="flex items-start gap-2.5 text-xs text-amber-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(session.returnRulesAcked) || Boolean(session.returnRulesAckLines?.includes(line.key))}
                            onChange={(e) => toggleReturnRuleAck(line.key, e.target.checked)}
                            className="mt-0.5 w-4 h-4 accent-[#073922]"
                          />
                          <span>
                            <strong>{line.name}:</strong> {line.text} (Customer informed)
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  {/* Accessory fit warnings */}
                  {incompatibleLines.length > 0 && (
                    <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-rose-900">
                        Accessory fit check warning
                      </div>
                      {incompatibleLines.map((line) => (
                        <label key={line.key} className="flex items-start gap-2.5 text-xs text-rose-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(session.compatAckSkus?.includes(line.key))}
                            onChange={(e) => toggleCompatAck(line.key, e.target.checked)}
                            className="mt-0.5 w-4 h-4 accent-[#073922]"
                          />
                          <span>
                            <strong>{line.name}</strong> may not fit customer&apos;s saved device ({line.note || "incompatible"}). Customer confirms it&apos;s for another device.
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={session.items.length === 0 || !allReturnRulesAcked || !allCompatAcked}
                      onClick={() => setStep(3)}
                      className="min-h-[48px] inline-flex items-center gap-2 px-6 rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-40 cursor-pointer"
                    >
                      Continue to Address & slot
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </section>
              )}

              {/* STEP 3: ADDRESS & SLOT */}
              {step === 3 && session && (
                <section aria-label="Address and delivery slot" className="space-y-5">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#073922]">3. Delivery address & slot</h2>
                    <p className="text-xs text-[#6B7280]">Pick a saved masked address and an available slot.</p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                      Saved addresses
                    </div>
                    <div className="grid grid-cols-1 gap-2.5">
                      {(customer?.addresses ?? []).map((addr) => {
                        const selected = session.addressId === addr.id;
                        return (
                          <button
                            key={addr.id}
                            type="button"
                            onClick={async () => {
                              const res = await patchPhoneSessionApi(session.sessionCode, {
                                addressId: addr.id,
                              });
                              if (res.ok) setSession(res.data);
                            }}
                            className={cn(
                              "min-h-[56px] w-full text-left p-3.5 rounded-xl border transition cursor-pointer",
                              selected
                                ? "border-[#073922] bg-[#EAF7EF]"
                                : "border-[#E5E7EB] hover:border-[#0B5132]"
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-bold text-[#073922]">
                                {addr.label || "Address"} · {addr.area} {addr.pincode}
                              </span>
                              {selected && <CheckCircle2 className="w-4 h-4 text-[#0B5132]" />}
                            </div>
                            <p className="text-xs text-[#4B5563] mt-0.5">
                              {addr.maskedLine} {addr.landmark ? `(${addr.landmark})` : ""}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Delivery slots */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold uppercase tracking-wider text-[#6B7280] flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5" />
                        Delivery slot ({slotDate})
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {slots.map((slot) => {
                        const active = session.slotDate === slotDate && session.slotCode === slot.id;
                        return (
                          <button
                            key={slot.id}
                            type="button"
                            onClick={async () => {
                              const res = await patchPhoneSessionApi(session.sessionCode, {
                                slotDate,
                                slotCode: slot.id,
                              });
                              if (res.ok) setSession(res.data);
                            }}
                            className={cn(
                              "min-h-[44px] px-3.5 rounded-xl border text-xs font-bold transition cursor-pointer",
                              active
                                ? "bg-[#073922] text-white border-[#073922]"
                                : "bg-white text-[#111827] border-[#D1D5DB] hover:border-[#0B5132]"
                            )}
                          >
                            {slot.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={!session.addressId || !session.slotCode}
                      onClick={() => setStep(4)}
                      className="min-h-[48px] inline-flex items-center gap-2 px-6 rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-40 cursor-pointer"
                    >
                      Continue to Review & confirm
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </section>
              )}

              {/* STEP 4: REVIEW & OTP */}
              {step === 4 && session && (
                <section aria-label="Review and confirm with OTP" className="space-y-5">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#073922]">4. Payment & customer OTP</h2>
                    <p className="text-xs text-[#6B7280]">
                      Confirm payment mode, send the code, and enter the 6-digit OTP read by the customer.
                    </p>
                  </div>

                  {/* Payment choice */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await patchPhoneSessionApi(session.sessionCode, {
                          paymentMethod: "cod",
                        });
                        if (res.ok) setSession(res.data);
                      }}
                      className={cn(
                        "min-h-[64px] p-4 rounded-xl border text-left transition cursor-pointer",
                        session.paymentMethod === "cod"
                          ? "border-[#073922] bg-[#EAF7EF]"
                          : "border-[#E5E7EB] hover:border-[#0B5132]"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-[#073922]">Cash on Delivery</span>
                        <ShieldCheck className="w-4 h-4 text-[#0B5132]" />
                      </div>
                      <p className="text-xs text-[#4B5563] mt-1">
                        {session.codGate?.requiresAdvance && session.codGate.advancePaise
                          ? `Needs 20% advance by payment link (${formatINR(
                              session.codGate.advancePaise / 100
                            )} now, ${formatINR((session.codGate.remainderPaise ?? 0) / 100)} cash)`
                          : "Customer pays cash/UPI at delivery"}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        const res = await patchPhoneSessionApi(session.sessionCode, {
                          paymentMethod: "payment_link",
                        });
                        if (res.ok) setSession(res.data);
                      }}
                      className={cn(
                        "min-h-[64px] p-4 rounded-xl border text-left transition cursor-pointer",
                        session.paymentMethod === "payment_link"
                          ? "border-[#073922] bg-[#EAF7EF]"
                          : "border-[#E5E7EB] hover:border-[#0B5132]"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-[#073922]">Payment Link (UPI / Card)</span>
                        <CreditCard className="w-4 h-4 text-[#0B5132]" />
                      </div>
                      <p className="text-xs text-[#4B5563] mt-1">
                        Customer pays online via Razorpay link before picking
                      </p>
                    </button>
                  </div>

                  {/* Duplicate warning */}
                  {session.duplicateWarning && (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                      <div className="flex items-center gap-2 text-amber-900 font-extrabold text-xs uppercase">
                        <AlertTriangle className="w-4 h-4" />
                        Possible duplicate of {session.duplicateWarning.orderCode} placed{" "}
                        {session.duplicateWarning.minutesAgo} min ago
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-amber-950 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={duplicateConfirmed}
                          onChange={(e) => setDuplicateConfirmed(e.target.checked)}
                          className="w-4 h-4 accent-[#073922]"
                        />
                        Customer confirms this is a new order
                      </label>
                    </div>
                  )}

                  {smsBlocked && (
                    <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-sm flex items-start gap-2.5">
                      <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
                      <div>
                        <strong>SMS not set up yet</strong> — this customer has no email on file and can&apos;t confirm by code right now.
                      </div>
                    </div>
                  )}

                  {otpError && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm">
                      {otpError}
                    </div>
                  )}

                  {!otpSent ? (
                    <button
                      type="button"
                      disabled={
                        otpBusy ||
                        smsBlocked ||
                        !session.paymentMethod ||
                        (Boolean(session.duplicateWarning) && !duplicateConfirmed)
                      }
                      onClick={handleSendOtp}
                      className="w-full min-h-[48px] rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-40 cursor-pointer"
                    >
                      {otpBusy ? "Sending confirmation code..." : "Send confirmation code"}
                    </button>
                  ) : (
                    <div className="p-5 rounded-2xl bg-[#FAF8F2] border border-[#0B5132]/30 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-extrabold text-[#073922]">
                            Enter 6-digit code read by customer
                          </div>
                          <p className="text-xs text-[#6B7280]">
                            Sent to {otpSent.sentTo} ({otpSent.channels.join(", ")})
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={resendCooldown > 0 || otpBusy}
                          onClick={handleSendOtp}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#D1D5DB] bg-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : "Resend code"}
                        </button>
                      </div>

                      <div className="flex items-center justify-center gap-2">
                        {otpDigits.map((digit, idx) => (
                          <input
                            key={idx}
                            ref={(el) => {
                              otpRefs.current[idx] = el;
                            }}
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={digit}
                            aria-label={`OTP digit ${idx + 1}`}
                            onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                            onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                            className="w-12 h-14 text-center text-xl font-extrabold rounded-xl border border-[#D1D5DB] bg-white focus:outline-none focus:ring-2 focus:ring-[#073922]"
                          />
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={otpBusy || otpDigits.join("").length !== 6}
                        onClick={handleVerifyOtp}
                        className="w-full min-h-[48px] rounded-xl bg-[#073922] text-white font-bold text-sm hover:bg-[#0B5132] disabled:opacity-40 cursor-pointer"
                      >
                        {otpBusy ? "Verifying & placing order..." : "Confirm & place order"}
                      </button>
                    </div>
                  )}

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
        </main>

        {/* Sticky Right Bill Panel */}
        <aside className="lg:col-span-3 lg:sticky lg:top-6 bg-white border border-[#E5E7EB] rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-3">
            <h3 className="text-sm font-extrabold text-[#073922]">Bill Summary</h3>
            {session && (
              <span className="text-[11px] font-mono text-[#6B7280]">{session.sessionCode}</span>
            )}
          </div>

          {!session ? (
            <p className="text-xs text-[#6B7280]">Look up a customer to start calculating the order bill.</p>
          ) : (() => {
            const qSum = session.quote?.summary ?? session.quote;
            const itemsTotal = qSum?.itemsTotalPaise ?? session.quote?.subtotalPaise ?? 0;
            const discountTotal = (qSum?.discountPaise ?? 0) + (qSum?.offerDiscountPaise ?? 0);
            const deliveryTotal = qSum?.deliveryFeePaise ?? session.quote?.deliveryPaise ?? 0;
            const grandTotal = qSum?.totalPaise ?? 0;
            return (
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-[#4B5563]">
                <span>Items ({session.items.reduce((acc, l) => acc + l.qty, 0)})</span>
                <span>{formatINR(itemsTotal / 100)}</span>
              </div>
              {discountTotal > 0 && (
                <div className="flex justify-between text-[#0B5132] font-semibold">
                  <span>{session.quote?.bestOffer?.title || session.quote?.offerLabel || "Offer savings"}</span>
                  <span>−{formatINR(discountTotal / 100)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#4B5563]">
                <span>Delivery</span>
                <span>{deliveryTotal === 0 ? "FREE" : formatINR(deliveryTotal / 100)}</span>
              </div>
              <div className="border-t border-[#E5E7EB] pt-2.5 flex justify-between text-base font-extrabold text-[#073922]">
                <span>Total</span>
                <span>{formatINR(grandTotal / 100)}</span>
              </div>

              {(session.quote?.changes?.length ?? 0) > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                  {session.quote?.changes?.map((c, i) => (
                    <div key={i}>• {c}</div>
                  ))}
                </div>
              )}
            </div>
            );
          })()}
        </aside>
      </div>
    </div>
  );
}
