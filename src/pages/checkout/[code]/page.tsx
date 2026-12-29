import { SubstitutionChooser } from "@/components/checkout/SubstitutionChooser";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Gift,
  HelpCircle,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  UserCheck,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, inputCls, toast } from "@/components/ui/primitives";
import { useAuth, useCart } from "@/store";
import { useFit } from "@/lib/api/fit";
import { createAddressApi, fetchAddressesApi, useCustomerAccountApi } from "@/lib/api/customer";
import { checkPincodeApi, fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { toSkuCode } from "@/lib/api/cart";
import { fetchMyCodTrustApi, type CodTrustSummary } from "@/lib/api/codProtection";
import { addDays, formatDay, formatINR, isoDay } from "@/lib/format";
import { loadRazorpayCheckoutScript, simulateMockPaymentApi } from "@/lib/api/checkout";
import {
  createCheckoutSessionApi,
  getCheckoutSessionApi,
  inlineAuthStartApi,
  inlineAuthVerifyApi,
  patchCheckoutSessionApi,
  payCheckoutSessionApi,
  verifyCheckoutSessionPaymentApi,
  type CheckoutSessionData,
} from "@/lib/api/checkoutV2";
import { apiRequest } from "@/lib/api/http";
import {
  OfflineBanner,
  PaymentStateOverlay,
  useNetworkOffline,
  type PaymentOverlayState,
} from "@/components/checkout/PaymentStateOverlay";

const PAY_METHODS = [
  { id: "upi", label: "UPI", sub: "GPay, PhonePe, Paytm, any UPI" },
  { id: "card", label: "Credit / Debit Card", sub: "Visa, Mastercard, RuPay" },
  { id: "netbanking", label: "Netbanking", sub: "All major Indian banks" },
  { id: "wallet", label: "Wallets", sub: "Paytm, Amazon Pay" },
  { id: "cod", label: "Cash on Delivery", sub: "Pay by cash or UPI at door" },
  {
    id: "bank_transfer",
    label: "Bank Transfer (NEFT / IMPS / RTGS)",
    sub: "We'll keep your items for 24 hours while you transfer.",
  },
] as const;

export default function SmartCheckoutPage() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const offline = useNetworkOffline();
  const customerId = useAuth((s) => s.customerId);
  const authCustomer = useAuth((s) => s.customer);
  const setAuthCustomer = useAuth((s) => s.setCustomer);
  const cartItems = useCart((s) => s.items);
  const clearCart = useCart((s) => s.clear);

  const addresses = useCustomerAccountApi((s) => s.addresses);

  const [session, setSession] = useState<CheckoutSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openCard, setOpenCard] = useState<"who" | "where" | "when" | "pay">("where");
  const [codTrust, setCodTrust] = useState<CodTrustSummary | null>(null);
  const [offersModalOpen, setOffersModalOpen] = useState(false);
  const [mobileBillOpen, setMobileBillOpen] = useState(false);
  const [overlay, setOverlay] = useState<PaymentOverlayState>({ kind: "idle" });
  const [mockPopup, setMockPopup] = useState<{
    sessionCode: string;
    orderCode: string;
    gatewayOrderId: string;
    amountPaise: number;
  } | null>(null);

  // Card 1: Who (inline auth + profile completion)
  const [authChannel, setAuthChannel] = useState<"phone" | "email">("phone");
  const [identifier, setIdentifier] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [resendSec, setResendSec] = useState(0);
  const [authBusy, setAuthBusy] = useState(false);
  const [profName, setProfName] = useState("");
  const [profContact, setProfContact] = useState("");
  const [profTerms, setProfTerms] = useState(true);

  // Card 2: Where (pincode-first new address)
  const [showNewAddr, setShowNewAddr] = useState(false);
  const [newPin, setNewPin] = useState("641004");
  const [pinInfo, setPinInfo] = useState<{
    serviceable: boolean;
    area?: string;
    city?: string;
    message?: string;
  } | null>(null);
  const [newLabel, setNewLabel] = useState("Home");
  const [newRecipient, setNewRecipient] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newLine1, setNewLine1] = useState("");
  const [newLandmark, setNewLandmark] = useState("");
  const [newFloor, setNewFloor] = useState("");
  const [newLift, setNewLift] = useState(true);
  const [newGate, setNewGate] = useState("");
  const [addrBusy, setAddrBusy] = useState(false);

  // Card 3: When (slots)
  const [slotsByDay, setSlotsByDay] = useState<
    Array<{
      date: string;
      slots: Array<{
        slotCode: string;
        label: string;
        available: boolean;
        remainingCapacity?: number;
        reason?: string | null;
      }>;
    }>
  >([]);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  // Hold countdown ticker
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (resendSec <= 0) return;
    const t = window.setTimeout(() => setResendSec((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendSec]);

  // Load session
  useEffect(() => {
    if (!customerId) {
      setLoading(false);
      setOpenCard("who");
      return;
    }
    if (!code || code === "new") {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void fetchAddressesApi();
    void fetchMyCodTrustApi().then((r) => {
      if (r.ok) setCodTrust(r.data);
    });
    void getCheckoutSessionApi(code).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (
        (res.data.status === "paid" || res.data.status === "converted") &&
        res.data.orderCode
      ) {
        navigate(`/orders/${res.data.orderCode}/confirmed?session=${res.data.sessionCode}`, {
          replace: true,
        });
        return;
      }
      setSession(res.data);
      if (res.data.status === "open" && !res.data.exchangeQuoteCode) {
        try {
          const pendingQuote = sessionStorage.getItem("hm_exchange_quote");
          if (pendingQuote) {
            void patchCheckoutSessionApi(res.data.sessionCode, {
              exchangeQuoteCode: pendingQuote,
            }).then((patched) => {
              if (alive && patched.ok) {
                setSession(patched.data);
              }
            });
          }
        } catch {
          // ignore storage errors
        }
      }
      if (res.data.status === "expired") {
        setOverlay({ kind: "expired" });
      }
      if (!res.data.addressId) setOpenCard("where");
      else if (!res.data.slotCode) setOpenCard("when");
      else setOpenCard("pay");
    });
    return () => {
      alive = false;
    };
  }, [code, customerId]);

  // Pincode-first live check
  useEffect(() => {
    if (!showNewAddr || !/^\d{6}$/.test(newPin)) {
      setPinInfo(null);
      return;
    }
    let alive = true;
    void checkPincodeApi(newPin).then((res) => {
      if (!alive) return;
      if (!res.ok) {
        setPinInfo({ serviceable: false, message: "We don't deliver here yet" });
        return;
      }
      setPinInfo({
        serviceable: res.data.serviceable,
        area: res.data.area ?? undefined,
        city: res.data.cityId ?? undefined,
        message: res.data.serviceable
          ? `Delivers to ${res.data.area}`
          : "We don't deliver here yet",
      });
    });
    return () => {
      alive = false;
    };
  }, [showNewAddr, newPin]);

  // Fetch slots when address pincode is known
  useEffect(() => {
    const pin = session?.address?.pincode;
    if (!pin) return;
    let alive = true;
    const dates = [0, 1, 2].map((d) => isoDay(addDays(new Date(), d)));
    void Promise.all(dates.map((d) => fetchDeliverySlotsApi(pin, d))).then((results) => {
      if (!alive) return;
      const days = dates.map((d, i) => ({
        date: d,
        slots: results[i].ok
          ? results[i].data.map((s) => ({
              slotCode: s.id,
              label: s.label,
              available: true,
            }))
          : [],
      }));
      setSlotsByDay(days);
      setSelectedDay((prev) => prev ?? session?.slotDate ?? days[0]?.date ?? null);
    });
    return () => {
      alive = false;
    };
  }, [session?.address?.pincode, session?.slotDate]);

  const hasHeavyItems = useMemo(
    () =>
      Boolean(
        session?.items.some(
          (i) => i.handling?.includes("heavy") || i.handling?.includes("two_person")
        )
      ),
    [session?.items]
  );

  const ackedProducts = useFit((s) => s.ackedProducts);
  useEffect(() => {
    // Acks given in the cart carry over to this session.
    if (!session?.compat) return;
    const todo: Record<string, boolean> = {};
    for (const it of session.items) {
      const c = session.compat[it.skuCode];
      if (c?.status === "not_compatible" && !c.ackOtherDevice && ackedProducts.includes(it.productCode)) {
        todo[it.skuCode] = true;
      }
    }
    if (Object.keys(todo).length > 0) void patchSession({ compatAck: todo });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.sessionCode, session?.compat, ackedProducts]);

  const patchSession = async (patch: Record<string, unknown>, nextCard?: "where" | "when" | "pay") => {
    if (!session) return;
    setError(null);
    const res = await patchCheckoutSessionApi(session.sessionCode, patch);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setSession(res.data);
    if (nextCard) setOpenCard(nextCard);
  };

  const handleSendOtp = async () => {
    setAuthBusy(true);
    setError(null);
    const res = await inlineAuthStartApi({ channel: authChannel, identifier });
    setAuthBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setOtpSent(true);
    setResendSec(30);
  };

  const handleVerifyOtp = async () => {
    setAuthBusy(true);
    setError(null);
    const guestMapped = cartItems.map((ci) => ({
      skuCode: toSkuCode(ci),
      qty: ci.qty,
      weightGrams: ci.weightGrams,
    }));
    const res = await inlineAuthVerifyApi({
      channel: authChannel,
      identifier,
      code: otpCode,
      source: "cart",
      guestItems: guestMapped,
    });
    setAuthBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setAuthCustomer(res.data.customer as never);
    void fetchAddressesApi();
    void fetchMyCodTrustApi().then((r) => {
      if (r.ok) setCodTrust(r.data);
    });
    if (res.data.checkoutSession) {
      setSession(res.data.checkoutSession);
      navigate(`/checkout/${res.data.checkoutSession.sessionCode}`, { replace: true });
      setOpenCard("where");
    } else if (!code || code === "new") {
      const created = await createCheckoutSessionApi({
        source: "cart",
        items: guestMapped,
      });
      if (created.ok) {
        setSession(created.data);
        navigate(`/checkout/${created.data.sessionCode}`, { replace: true });
        setOpenCard("where");
      }
    }
  };

  const handleCompleteProfile = async () => {
    setAuthBusy(true);
    const res = await apiRequest<{ fullName: string; profileCompleted: boolean }>(
      "PATCH",
      "/customer/profile",
      {
        fullName: profName,
        ...(authCustomer?.email ? {} : { email: profContact }),
        acceptTerms: profTerms,
      }
    );
    setAuthBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    if (authCustomer) {
      setAuthCustomer({ ...authCustomer, fullName: profName, profileCompleted: true } as never);
    }
    setOpenCard("where");
  };

  const handleSaveAddress = async () => {
    if (!pinInfo?.serviceable) return;
    setAddrBusy(true);
    setError(null);
    const res = await createAddressApi({
      label: newLabel,
      recipientName: newRecipient || authCustomer?.name || "Customer",
      phone: newPhone || authCustomer?.phone || "9876543210",
      line1: newLine1,
      area: pinInfo.area || "Coimbatore",
      pincode: newPin,
      isDefault: addresses.length === 0,
    });
    setAddrBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setShowNewAddr(false);
    if (session) {
      await patchSession({ addressId: res.data.id }, "when");
    }
  };

  const handlePay = async (overrideVersion?: number) => {
    if (!session || offline) return;
    setError(null);
    const idemKey = `cv2-pay-${session.sessionCode}-${Date.now()}`;
    const res = await payCheckoutSessionApi(
      session.sessionCode,
      {
        expectedQuoteVersion: overrideVersion ?? session.quoteVersion,
        paymentMethod: session.paymentMethod ?? "upi",
        paymentSubmethod: session.paymentSubmethod,
      },
      idemKey
    );

    if (!res.ok) {
      if (res.error.code === "QUOTE_CHANGED" && res.error.details) {
        const d = res.error.details as {
          quoteVersion: number;
          quote: CheckoutSessionData["quote"];
          changes: string[];
        };
        setSession({ ...session, quote: d.quote, quoteVersion: d.quoteVersion, changes: d.changes });
        setOverlay({
          kind: "price_changed",
          newTotalPaise: d.quote.summary.totalPaise,
          changes: d.changes,
        });
        return;
      }
      if (res.error.code === "SESSION_EXPIRED") {
        setOverlay({ kind: "expired" });
        return;
      }
      setError(res.error.message);
      return;
    }

    const { status, orderCode, payment } = res.data;
    if (status === "converted" || status === "paid") {
      if (session.source === "cart") clearCart();
      navigate(
        session.paymentMethod === "bank_transfer"
          ? `/orders/${orderCode}`
          : `/orders/${orderCode}/confirmed?session=${session.sessionCode}`,
        { replace: true }
      );
      return;
    }
    if (!payment) {
      setError("Unable to start payment. Please try again.");
      return;
    }

    const isMockPay =
      payment.keyId?.startsWith("rzp_mock") || payment.gatewayOrderId.startsWith("order_mock");
    if (isMockPay) {
      if (import.meta.env.VITE_DEV_PAYMENT_SIM === "true") {
        setMockPopup({
          sessionCode: session.sessionCode,
          orderCode,
          gatewayOrderId: payment.gatewayOrderId,
          amountPaise: payment.amountPaise,
        });
        return;
      }
      setError("Payment gateway is in mock mode; Razorpay test keys are required.");
      return;
    }

    const loaded = await loadRazorpayCheckoutScript();
    const RzpCtor = (window as unknown as { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void } }).Razorpay;
    if (!loaded || typeof RzpCtor !== "function") {
      setOverlay({
        kind: "failed",
        message: "Unable to load Razorpay checkout. Please try again.",
        codAllowed: true,
      });
      return;
    }

    const rzp = new RzpCtor({
      key: payment.keyId,
      amount: payment.amountPaise,
      currency: payment.currency || "INR",
      name: "HyperMart",
      description: `Order ${orderCode}`,
      order_id: payment.gatewayOrderId,
      prefill: payment.prefill,
      handler: async (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        setOverlay({ kind: "processing", sessionCode: session.sessionCode, orderCode });
        const vr = await verifyCheckoutSessionPaymentApi(session.sessionCode, {
          gatewayOrderId: resp.razorpay_order_id,
          gatewayPaymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
        });
        if (vr.ok) {
          if (session.source === "cart") clearCart();
          navigate(`/orders/${orderCode}/confirmed?session=${session.sessionCode}`);
        } else {
          setOverlay({
            kind: "failed",
            message: vr.error.message,
            moneyDeductedHint: true,
            codAllowed: true,
          });
        }
      },
      modal: {
        ondismiss: () => {
          setOverlay({
            kind: "failed",
            message: "Payment window closed before completion.",
            codAllowed: true,
          });
        },
      },
    });
    rzp.open();
  };

  const handleMockAction = async (outcome: "success" | "fail") => {
    if (!mockPopup || !session) return;
    const { sessionCode, orderCode, gatewayOrderId } = mockPopup;
    setMockPopup(null);
    if (outcome === "fail") {
      await simulateMockPaymentApi(orderCode, "failure");
      setOverlay({ kind: "failed", message: "Simulated bank decline.", codAllowed: true });
      return;
    }
    setOverlay({ kind: "processing", sessionCode, orderCode });
    const sim = await simulateMockPaymentApi(orderCode, "success");
    if (!sim.ok) {
      setOverlay({ kind: "failed", message: sim.error.message, codAllowed: true });
      return;
    }
    if (session.source === "cart") clearCart();
    navigate(`/orders/${orderCode}/confirmed?session=${sessionCode}`);
  };

  const holdRemainingSec = session?.holdExpiresAt
    ? Math.max(0, Math.floor((new Date(session.holdExpiresAt).getTime() - nowMs) / 1000))
    : null;
  const holdText =
    holdRemainingSec !== null
      ? `${String(Math.floor(holdRemainingSec / 60)).padStart(2, "0")}:${String(holdRemainingSec % 60).padStart(2, "0")}`
      : null;

  const summary = session?.quote?.summary;
  const totalRs = summary ? Math.round(summary.totalPaise / 100) : 0;
  const freeGapRs = summary ? Math.round((summary.freeDeliveryGapPaise || 0) / 100) : 0;
  const thresholdRs = summary ? Math.round((summary.freeDeliveryThresholdPaise || 49900) / 100) : 499;
  const profileIncomplete = Boolean(customerId && authCustomer?.profileCompleted === false);
  const payDisabledReason = !customerId
    ? "Sign in to continue"
    : profileIncomplete
    ? "Complete your profile"
    : !session?.addressId
    ? "Choose a delivery address"
    : !session?.slotCode
    ? "Choose a delivery slot"
    : !session?.paymentMethod
    ? "Choose a payment method"
    : session?.ackRequired
    ? "Please confirm the return rules"
    : session?.compatAckRequired
    ? "Please confirm the item is for another device"
    : null;

  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Cart", href: "/cart" }, { label: "Checkout" }]}>
      <div className="mx-auto max-w-6xl space-y-5 pb-24 lg:pb-10">
        <OfflineBanner />

        {error && (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {loading && (
          <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
            <div className="space-y-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-3xl bg-stone-100" />
              ))}
            </div>
            <div className="h-80 animate-pulse rounded-3xl bg-stone-100" />
          </div>
        )}

        {!loading && (
          <div className="grid gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
            {/* Left column: 4 smart auto-collapsing cards */}
            <div className="space-y-4">
              {/* CARD 1: WHO */}
              <section className="rounded-3xl border border-stone-200 bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-sm font-bold text-emerald-700">
                      {customerId && !profileIncomplete ? <Check className="h-4 w-4" /> : "1"}
                    </span>
                    <div>
                      <h2 className="text-base font-bold text-ink">Who</h2>
                      {customerId && !profileIncomplete && (
                        <p className="text-xs text-muted">
                          Signed in as <strong>{authCustomer?.name || "Customer"}</strong>{" "}
                          {authCustomer?.phone ? `· ${authCustomer.phone}` : ""}
                        </p>
                      )}
                    </div>
                  </div>
                  {customerId && !profileIncomplete && openCard !== "who" && (
                    <button
                      type="button"
                      onClick={() => setOpenCard("who")}
                      className="min-h-[44px] px-2 text-xs font-bold text-emerald-700"
                    >
                      Change
                    </button>
                  )}
                </div>

                {(!customerId || profileIncomplete || openCard === "who") && (
                  <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
                    {!customerId ? (
                      <>
                        <div className="flex gap-2">
                          {(["phone", "email"] as const).map((ch) => (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => {
                                setAuthChannel(ch);
                                setOtpSent(false);
                              }}
                              className={`min-h-[44px] flex-1 rounded-xl border text-xs font-semibold ${
                                authChannel === ch
                                  ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                                  : "border-stone-200 text-muted"
                              }`}
                            >
                              {ch === "phone" ? "Mobile OTP" : "Email OTP"}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            type={authChannel === "email" ? "email" : "tel"}
                            value={identifier}
                            onChange={(e) => setIdentifier(e.target.value)}
                            placeholder={
                              authChannel === "email" ? "you@example.com" : "10-digit mobile number"
                            }
                            className={`${inputCls} flex-1`}
                          />
                          {!otpSent && (
                            <button
                              type="button"
                              disabled={authBusy}
                              onClick={handleSendOtp}
                              className={`${btn("primary")} min-h-[44px]`}
                            >
                              {authBusy ? "Sending…" : "Send OTP"}
                            </button>
                          )}
                        </div>
                        {otpSent && (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={6}
                              value={otpCode}
                              onChange={(e) => setOtpCode(e.target.value)}
                              placeholder="6-digit OTP"
                              className={`${inputCls} flex-1 tracking-widest`}
                            />
                            <button
                              type="button"
                              disabled={authBusy}
                              onClick={handleVerifyOtp}
                              className={`${btn("primary")} min-h-[44px]`}
                            >
                              {authBusy ? "Verifying…" : "Verify & continue"}
                            </button>
                            <button
                              type="button"
                              disabled={resendSec > 0}
                              onClick={handleSendOtp}
                              className="min-h-[44px] px-2 text-xs font-semibold text-emerald-700 disabled:text-muted"
                            >
                              {resendSec > 0 ? `Resend in ${resendSec}s` : "Resend"}
                            </button>
                          </div>
                        )}
                      </>
                    ) : profileIncomplete ? (
                      <div className="space-y-3">
                        <p className="text-sm font-medium text-ink">
                          One quick detail to complete your account
                        </p>
                        <input
                          type="text"
                          value={profName}
                          onChange={(e) => setProfName(e.target.value)}
                          placeholder="Full name"
                          className={inputCls}
                        />
                        {!authCustomer?.email && (
                          <input
                            type="email"
                            value={profContact}
                            onChange={(e) => setProfContact(e.target.value)}
                            placeholder="Email address for receipts"
                            className={inputCls}
                          />
                        )}
                        <label className="flex items-center gap-2 text-xs text-muted">
                          <input
                            type="checkbox"
                            checked={profTerms}
                            onChange={(e) => setProfTerms(e.target.checked)}
                          />
                          I accept the HyperMart Terms &amp; Privacy Policy
                        </label>
                        <button
                          type="button"
                          disabled={authBusy || !profName.trim() || !profTerms}
                          onClick={handleCompleteProfile}
                          className={`${btn("primary")} min-h-[44px]`}
                        >
                          Save &amp; continue
                        </button>
                      </div>
                    ) : (
                      <p className="flex items-center gap-2 text-sm text-emerald-800">
                        <UserCheck className="h-4 w-4" /> Signed in as {authCustomer?.name}
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* CARD 2: WHERE */}
              {session && (
                <section className="rounded-3xl border border-stone-200 bg-white p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-sm font-bold text-emerald-700">
                        {session.address ? <Check className="h-4 w-4" /> : "2"}
                      </span>
                      <div>
                        <h2 className="text-base font-bold text-ink">Where</h2>
                        {session.address && openCard !== "where" && (
                          <p className="text-xs text-muted">
                            <strong>{session.address.label}</strong> · {session.address.line1},{" "}
                            {session.address.area}, {session.address.pincode}
                          </p>
                        )}
                      </div>
                    </div>
                    {openCard !== "where" && (
                      <button
                        type="button"
                        onClick={() => setOpenCard("where")}
                        className="min-h-[44px] px-2 text-xs font-bold text-emerald-700"
                      >
                        Change
                      </button>
                    )}
                  </div>

                  {openCard === "where" && (
                    <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {addresses.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => patchSession({ addressId: a.id }, "when")}
                            className={`min-h-[44px] rounded-2xl border p-3.5 text-left text-xs transition ${
                              session.addressId === a.id
                                ? "border-emerald-700 bg-emerald-50"
                                : "border-stone-200 hover:border-stone-300"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <strong className="text-sm text-ink">{a.label}</strong>
                              <span className="text-muted">{a.pincode}</span>
                            </div>
                            <p className="mt-1 text-muted">
                              {a.name} · {a.line1}, {a.area}
                            </p>
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowNewAddr((s) => !s)}
                        className="min-h-[44px] text-xs font-bold text-emerald-700 hover:underline"
                      >
                        {showNewAddr ? "Hide new address form" : "+ Add a new address"}
                      </button>

                      {showNewAddr && (
                        <div className="space-y-3 rounded-2xl bg-stone-50 p-4">
                          <div>
                            <label className="block text-xs font-semibold text-ink">
                              Pincode first
                            </label>
                            <input
                              type="text"
                              maxLength={6}
                              value={newPin}
                              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                              placeholder="6-digit Coimbatore pincode"
                              className={`${inputCls} mt-1`}
                            />
                            {pinInfo && (
                              <p
                                className={`mt-1 text-xs font-semibold ${
                                  pinInfo.serviceable ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                {pinInfo.message}
                              </p>
                            )}
                          </div>

                          {pinInfo?.serviceable && (
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <input
                                type="text"
                                value={newLabel}
                                onChange={(e) => setNewLabel(e.target.value)}
                                placeholder="Label (Home / Work)"
                                className={inputCls}
                              />
                              <input
                                type="text"
                                value={newRecipient}
                                onChange={(e) => setNewRecipient(e.target.value)}
                                placeholder="Recipient name"
                                className={inputCls}
                              />
                              <input
                                type="tel"
                                value={newPhone}
                                onChange={(e) => setNewPhone(e.target.value)}
                                placeholder="10-digit phone"
                                className={inputCls}
                              />
                              <input
                                type="text"
                                value={newLine1}
                                onChange={(e) => setNewLine1(e.target.value)}
                                placeholder="House / Flat / Street"
                                className={inputCls}
                              />
                              <input
                                type="text"
                                value={newLandmark}
                                onChange={(e) => setNewLandmark(e.target.value)}
                                placeholder="Landmark (optional)"
                                className={inputCls}
                              />
                              <input
                                type="text"
                                value={newGate}
                                onChange={(e) => setNewGate(e.target.value)}
                                placeholder="Gate / security note (optional)"
                                className={inputCls}
                              />
                              {hasHeavyItems && (
                                <>
                                  <input
                                    type="number"
                                    value={newFloor}
                                    onChange={(e) => setNewFloor(e.target.value)}
                                    placeholder="Floor number"
                                    className={inputCls}
                                  />
                                  <label className="flex items-center gap-2 text-xs text-ink">
                                    <input
                                      type="checkbox"
                                      checked={newLift}
                                      onChange={(e) => setNewLift(e.target.checked)}
                                    />
                                    Service lift available
                                  </label>
                                </>
                              )}
                              <div className="sm:col-span-2">
                                <button
                                  type="button"
                                  disabled={addrBusy || newLine1.trim().length < 4}
                                  onClick={handleSaveAddress}
                                  className={`${btn("primary")} min-h-[44px]`}
                                >
                                  {addrBusy ? "Saving…" : "Deliver here"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <SubstitutionChooser
                        value={session.substitutionPref}
                        items={session.items.map((it) => ({
                          skuCode: it.skuCode,
                          name: it.name,
                        }))}
                        perItem={session.substitutionPrefs}
                        onChange={(patch) => patchSession(patch)}
                      />

                      {/* Gift / Deliver to someone else */}
                      <div className="border-t border-stone-100 pt-3">
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                          <input
                            type="checkbox"
                            checked={session.giftWrap}
                            onChange={(e) => patchSession({ giftWrap: e.target.checked })}
                          />
                          <Gift className="h-4 w-4 text-emerald-700" />
                          Deliver as a gift / to someone else
                        </label>
                        {session.giftWrap && (
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              defaultValue={session.giftName ?? ""}
                              onBlur={(e) => patchSession({ giftName: e.target.value })}
                              placeholder="Recipient name"
                              className={inputCls}
                            />
                            <input
                              type="text"
                              defaultValue={session.giftMessage ?? ""}
                              onBlur={(e) => patchSession({ giftMessage: e.target.value })}
                              placeholder="Gift message"
                              className={inputCls}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* CARD 3: WHEN */}
              {session && (
                <section className="rounded-3xl border border-stone-200 bg-white p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-sm font-bold text-emerald-700">
                        {session.slotCode ? <Check className="h-4 w-4" /> : "3"}
                      </span>
                      <div>
                        <h2 className="text-base font-bold text-ink">When</h2>
                        {session.slotDate && session.slotCode && openCard !== "when" && (
                          <p className="text-xs text-muted">
                            Arriving <strong>{formatDay(session.slotDate)}</strong> ·{" "}
                            {slotsByDay
                              .find((d) => d.date === session.slotDate)
                              ?.slots.find((s) => s.slotCode === session.slotCode)?.label ??
                              slotsByDay
                                .flatMap((d) => d.slots)
                                .find((s) => s.slotCode === session.slotCode)?.label ??
                              session.slotCode}
                          </p>
                        )}
                      </div>
                    </div>
                    {openCard !== "when" && (
                      <button
                        type="button"
                        onClick={() => setOpenCard("when")}
                        className="min-h-[44px] px-2 text-xs font-bold text-emerald-700"
                      >
                        Change
                      </button>
                    )}
                  </div>

                  {openCard === "when" && (
                    <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
                      {/* Day strip */}
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {slotsByDay.map((d, i) => (
                          <button
                            key={d.date}
                            type="button"
                            onClick={() => setSelectedDay(d.date)}
                            className={`min-h-[44px] shrink-0 rounded-2xl border px-4 text-xs font-semibold ${
                              (selectedDay ?? slotsByDay[0]?.date) === d.date
                                ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                                : "border-stone-200 text-muted"
                            }`}
                          >
                            {i === 0 ? "Today" : i === 1 ? "Tomorrow" : formatDay(d.date)}
                          </button>
                        ))}
                      </div>

                      {/* Split Shipment Plan (Item 5) */}
                      {session.quote.shipmentPlan?.splitRequired && (
                        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-amber-900">
                              Arrives in {session.quote.shipmentPlan.shipments.length} deliveries (Bike + Van)
                            </span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                              Single delivery fee charged
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {session.quote.shipmentPlan.shipments.map((sh) => {
                              const currentSlots = session.shipmentSlots ?? [];
                              const chosen = currentSlots.find(
                                (s) => s.vehicleType === sh.vehicleType
                              );
                              const activeDate = selectedDay ?? slotsByDay[0]?.date;
                              const daySlots =
                                slotsByDay.find((d) => d.date === activeDate)?.slots ?? [];
                              return (
                                <div
                                  key={sh.vehicleType}
                                  className="rounded-xl border border-amber-200/80 bg-white p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between text-[11px] font-bold text-ink">
                                    <span className="uppercase">
                                      {sh.vehicleType === "van" ? "Van Delivery" : "Bike Delivery"}
                                    </span>
                                    <span className="text-muted font-normal">
                                      {sh.skus.length} item{sh.skus.length === 1 ? "" : "s"}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {daySlots.slice(0, 3).map((sl) => {
                                      const isPicked =
                                        chosen?.slotCode === sl.slotCode &&
                                        chosen?.slotDate === activeDate;
                                      return (
                                        <button
                                          key={`${sh.vehicleType}-${sl.slotCode}`}
                                          type="button"
                                          onClick={() => {
                                            const nextSlots = [
                                              ...currentSlots.filter(
                                                (s) => s.vehicleType !== sh.vehicleType
                                              ),
                                              {
                                                vehicleType: sh.vehicleType,
                                                slotDate: activeDate ?? "",
                                                slotCode: sl.slotCode,
                                              },
                                            ];
                                            void patchSession({ shipmentSlots: nextSlots });
                                          }}
                                          className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                                            isPicked
                                              ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                                              : "border-stone-200 text-muted hover:border-stone-300"
                                          }`}
                                        >
                                          {sl.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Slot chips */}
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(
                          slotsByDay.find((d) => d.date === (selectedDay ?? slotsByDay[0]?.date))
                            ?.slots ?? []
                        ).map((sl, idx) => {
                          const isSelected =
                            session.slotDate === (selectedDay ?? slotsByDay[0]?.date) &&
                            session.slotCode === sl.slotCode;
                          return (
                            <button
                              key={sl.slotCode}
                              type="button"
                              disabled={!sl.available}
                              onClick={() =>
                                patchSession(
                                  {
                                    slotDate: selectedDay ?? slotsByDay[0]?.date,
                                    slotCode: sl.slotCode,
                                  },
                                  "pay"
                                )
                              }
                              className={`flex min-h-[48px] items-center justify-between rounded-2xl border px-3.5 py-2 text-left text-xs transition ${
                                isSelected
                                  ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                                  : "border-stone-200 hover:border-stone-300 disabled:bg-stone-50 disabled:opacity-50"
                              }`}
                            >
                              <div>
                                <span className="block font-bold">{sl.label}</span>
                                {!sl.available && sl.reason && (
                                  <span className="text-[11px] text-muted">{sl.reason}</span>
                                )}
                                {sl.available &&
                                  sl.remainingCapacity !== undefined &&
                                  sl.remainingCapacity <= 5 && (
                                    <span className="text-[11px] font-semibold text-amber-700">
                                      {sl.remainingCapacity} left
                                    </span>
                                  )}
                              </div>
                              {sl.available && idx === 0 && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Fastest
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* CARD 4: PAY */}
              {session && (
                <section className="rounded-3xl border border-stone-200 bg-white p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-sm font-bold text-emerald-700">
                        4
                      </span>
                      <div>
                        <h2 className="text-base font-bold text-ink">Pay</h2>
                        <p className="text-xs text-muted">
                          Choose how you&apos;d like to complete this order
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2.5 border-t border-stone-100 pt-4">
                    {PAY_METHODS.map((m) => {
                      const active = session.paymentMethod === m.id;
                      const codBlocked = m.id === "cod" && session.quote.codEligible === false;
                      const btBlocked =
                        m.id === "bank_transfer" && session.quote.bankTransferAllowed === false;
                      const blocked = codBlocked || btBlocked;
                      const needsAdvance = m.id === "cod" && !codBlocked && codTrust?.codTier === "risky";
                      const advanceRs = needsAdvance ? Math.round(((summary?.totalPaise ?? 0) * 0.2) / 100) : 0;
                      const doorRs = needsAdvance ? Math.round((summary?.totalPaise ?? 0) / 100) - advanceRs : 0;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={blocked}
                          onClick={() => patchSession({ paymentMethod: m.id })}
                          className={`flex min-h-[52px] w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition ${
                            blocked
                              ? "cursor-not-allowed border-stone-200 bg-stone-50 opacity-70"
                              : active
                              ? "border-emerald-700 bg-emerald-50"
                              : "border-stone-200 hover:border-stone-300"
                          }`}
                        >
                          <div>
                            <span className="block text-sm font-bold text-ink">{m.label}</span>
                            <span className={`text-xs ${blocked ? "font-semibold text-rose-700" : "text-muted"}`}>
                              {codBlocked
                                ? session.quote.codBlockedReason || "Cash on Delivery is not available for this pincode"
                                : btBlocked
                                ? session.quote.bankTransferReason || "Available for orders above ₹10,000 or business accounts"
                                : needsAdvance
                                ? `20% online advance (${formatINR(advanceRs)}) + ${formatINR(doorRs)} at door`
                                : m.sub}
                            </span>
                          </div>
                          {active && !blocked && <CheckCircle2 className="h-5 w-5 text-emerald-700" />}
                        </button>
                      );
                    })}

                    {/* Credits toggle */}
                    {(summary?.walletAvailablePaise ?? 0) > 0 && (
                      <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-2xl border border-stone-200 px-4 py-2.5 text-sm">
                        <span>
                          Use HyperMart credits (
                          {formatINR(Math.round((summary?.walletAvailablePaise ?? 0) / 100))}{" "}
                          available)
                        </span>
                        <input
                          type="checkbox"
                          checked={(session.creditsAppliedPaise ?? 0) > 0}
                          onChange={(e) => patchSession({ useCredits: e.target.checked })}
                        />
                      </label>
                    )}

                    {/* Best offer row */}
                    <div className="flex items-center justify-between rounded-2xl bg-emerald-50/80 px-4 py-3 text-xs">
                      <div className="flex items-center gap-2 text-emerald-900">
                        <Tag className="h-4 w-4 shrink-0" />
                        <span>
                          {session.appliedOfferCode ? (
                            <>
                              <strong>{session.appliedOfferCode}</strong> applied · saving{" "}
                              {formatINR(Math.round((summary?.offerDiscountPaise ?? 0) / 100))}
                            </>
                          ) : (
                            "No promo applied"
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOffersModalOpen(true)}
                        className="min-h-[44px] px-2 font-bold text-emerald-800 hover:underline"
                      >
                        View offers
                      </button>
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Right column: Sticky bill */}
            {session && summary && (
              <aside className="space-y-4 lg:sticky lg:top-24">
                <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xs">
                  {/* Hold timer */}
                  {holdText && (
                    <div
                      className={`mb-4 flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-xs font-semibold ${
                        (holdRemainingSec ?? 999) <= 120
                          ? "bg-amber-50 text-amber-900"
                          : "bg-stone-50 text-muted"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-4 w-4" />
                        Items held for you · {holdText}
                      </span>
                      {!session.holdExtended && (
                        <button
                          type="button"
                          onClick={() => patchSession({ extendHold: true })}
                          className="font-bold text-emerald-700 hover:underline"
                        >
                          Hold 10 more min
                        </button>
                      )}
                    </div>
                  )}

                  {/* Stock issues */}
                  {session.stockIssues.length > 0 && (
                    <div className="mb-4 space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                      {session.stockIssues.map((iss) => (
                        <div key={iss.skuCode} className="flex items-center justify-between gap-2">
                          <span>
                            {iss.soldOut
                              ? `${iss.name} sold out`
                              : `Only ${iss.available} left for ${iss.name}`}
                          </span>
                          <div className="flex gap-1.5">
                            {!iss.soldOut && iss.available > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  patchSession({
                                    items: session.items.map((it) =>
                                      it.skuCode === iss.skuCode
                                        ? { skuCode: it.skuCode, qty: iss.available }
                                        : { skuCode: it.skuCode, qty: it.qty, weightGrams: it.weightGrams }
                                    ),
                                  })
                                }
                                className="font-bold text-emerald-800 underline"
                              >
                                Reduce to {iss.available}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                patchSession({
                                  items: session.items
                                    .filter((it) => it.skuCode !== iss.skuCode)
                                    .map((it) => ({
                                      skuCode: it.skuCode,
                                      qty: it.qty,
                                      weightGrams: it.weightGrams,
                                    })),
                                })
                              }
                              className="inline-flex items-center gap-1 font-bold text-rose-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Free delivery progress */}
                  {freeGapRs > 0 && (
                    <div className="mb-4 rounded-2xl bg-stone-50 p-3 text-xs">
                      <p className="font-semibold text-ink">
                        Add {formatINR(freeGapRs)} for free delivery
                      </p>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-stone-200">
                        <div
                          className="h-full bg-emerald-600 transition-all"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(((thresholdRs - freeGapRs) / thresholdRs) * 100)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Line-by-line bill */}
                  <div className="space-y-2 text-sm" aria-live="polite">
                    <h3 className="font-bold text-ink">Order summary ({session.items.length})</h3>
                    <dl className="space-y-1.5 text-xs text-muted">
                      {summary.discountPaise > 0 && (
                        <>
                          <div className="flex justify-between">
                            <dt>MRP total</dt>
                            <dd>
                              {formatINR(
                                Math.round((summary.itemsTotalPaise + summary.discountPaise) / 100)
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between text-emerald-700">
                            <dt>MRP savings</dt>
                            <dd>−{formatINR(Math.round(summary.discountPaise / 100))}</dd>
                          </div>
                        </>
                      )}
                      <div className="flex justify-between font-medium text-ink">
                        <dt>Item price</dt>
                        <dd>{formatINR(Math.round(summary.itemsTotalPaise / 100))}</dd>
                      </div>
                      {summary.offerDiscountPaise > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <dt>Offer ({session.appliedOfferCode})</dt>
                          <dd>−{formatINR(Math.round(summary.offerDiscountPaise / 100))}</dd>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <dt>Delivery</dt>
                        <dd>
                          {summary.deliveryFeePaise === 0
                            ? "FREE"
                            : formatINR(Math.round(summary.deliveryFeePaise / 100))}
                        </dd>
                      </div>
                      {summary.codFeePaise > 0 && (
                        <div className="flex justify-between">
                          <dt>COD fee</dt>
                          <dd>{formatINR(Math.round(summary.codFeePaise / 100))}</dd>
                        </div>
                      )}
                      {summary.creditsAppliedPaise > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <dt>Wallet credits</dt>
                          <dd>−{formatINR(Math.round(summary.creditsAppliedPaise / 100))}</dd>
                        </div>
                      )}
                      {((summary.exchangeCreditPaise ?? 0) > 0 || session.exchangeQuoteCode) && (
                        <div className="flex items-center justify-between text-emerald-700">
                          <dt className="flex items-center gap-1.5">
                            <span>Phone exchange credit</span>
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  sessionStorage.removeItem("hm_exchange_quote");
                                  sessionStorage.removeItem("hm_exchange_quote_amount");
                                } catch {
                                  // ignore
                                }
                                void patchSession({ exchangeQuoteCode: null });
                              }}
                              className="text-[10px] font-bold underline text-rose-700 hover:text-rose-800"
                            >
                              Remove
                            </button>
                          </dt>
                          <dd>
                            −{formatINR(Math.round((summary.exchangeCreditPaise ?? 0) / 100))}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {session.changes.length > 0 && (
                      <div className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                        {session.changes.map((c) => (
                          <p key={c}>• {c}</p>
                        ))}
                      </div>
                    )}

                    <div className="flex items-baseline justify-between border-t border-stone-200 pt-3">
                      <span className="text-sm font-bold text-ink">Total</span>
                      <span className="text-2xl font-extrabold text-ink">{formatINR(totalRs)}</span>
                    </div>
                  </div>

                  {/* Accessory fit */}
                  {session.compat &&
                    session.items
                      .filter((it) => session.compat?.[it.skuCode]?.status === "not_compatible")
                      .map((it) => {
                        const c = session.compat![it.skuCode];
                        return c.ackOtherDevice ? (
                          <p key={it.skuCode} className="mt-3 text-xs text-muted">
                            {it.name}: for another device
                          </p>
                        ) : (
                          <div
                            key={it.skuCode}
                            role="alert"
                            className="mt-3 space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5"
                          >
                            <p className="text-sm font-semibold text-amber-950">
                              {it.name} doesn't fit your <strong>{c.device?.label}</strong>
                            </p>
                            <button
                              type="button"
                              className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
                              onClick={() => void patchSession({ compatAck: { [it.skuCode]: true } })}
                            >
                              It's for another device
                            </button>
                          </div>
                        );
                      })}

                  {/* Return rules */}
                  {session.returnRules && session.returnRules.length > 0 && (
                    <ul className="mt-4 space-y-1 text-[11px] text-muted" aria-label="Return rule per item">
                      {session.returnRules.map((l) => (
                        <li key={l.lineId}>
                          <span className="font-semibold text-ink">{l.name ?? "Item"}</span> · {l.summary}
                        </li>
                      ))}
                    </ul>
                  )}
                  {session.ackLines && session.ackLines.length > 0 && (
                    <div
                      role="group"
                      aria-label="Return rules"
                      className="mt-4 space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5"
                    >
                      <p className="text-sm font-bold text-amber-950">Please note the return rules</p>
                      <ul className="space-y-1 text-xs text-amber-950">
                        {session.ackLines.map((l) => (
                          <li key={l.lineId}>
                            <span className="font-semibold">{l.name ?? "Item"}:</span> {l.summary}
                          </li>
                        ))}
                      </ul>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-amber-950">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-[#085A2E]"
                          checked={Boolean(session.returnRulesAcked)}
                          onChange={(e) => void patchSession({ returnRulesAck: e.target.checked })}
                        />
                        I understand the return rules for these items
                      </label>
                    </div>
                  )}

                  {/* Mock payment prompt */}
                  {mockPopup && (
                    <div className="mt-4 space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5">
                      <p className="text-xs font-semibold text-emerald-900">
                        Test mode payment ({formatINR(Math.round(mockPopup.amountPaise / 100))})
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleMockAction("success")}
                          className={`${btn("primary", "md", "flex-1 justify-center")} min-h-[44px]`}
                        >
                          Simulate success
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMockAction("fail")}
                          className={`${btn("secondary", "md", "justify-center")} min-h-[44px]`}
                        >
                          Simulate fail
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={offline || Boolean(payDisabledReason)}
                    onClick={() => handlePay()}
                    className={`${btn("primary", "lg", "mt-4 w-full justify-center text-base")} min-h-[48px]`}
                  >
                    {payDisabledReason
                      ? payDisabledReason
                      : session.paymentMethod === "cod"
                      ? `Place order · Cash ${formatINR(totalRs)}`
                      : `Pay ${formatINR(totalRs)}`}
                  </button>

                  <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                      Secure payment by Razorpay
                    </span>
                    <Link to="/help" className="inline-flex items-center gap-1 hover:underline">
                      <HelpCircle className="h-3.5 w-3.5" /> Need help?
                    </Link>
                  </div>
                </div>
              </aside>
            )}
          </div>
        )}
      </div>

      {/* Offers modal */}
      {offersModalOpen && session && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 sm:items-center"
          onClick={() => setOffersModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3 rounded-3xl bg-white p-5 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-ink">Available offers</h3>
            <div className="space-y-2">
              {session.quote.otherOffers.map((off) => (
                <div
                  key={off.code}
                  className={`flex items-center justify-between rounded-2xl border p-3 text-xs ${
                    session.appliedOfferCode === off.code
                      ? "border-emerald-700 bg-emerald-50"
                      : "border-stone-200"
                  }`}
                >
                  <div>
                    <p className="font-bold text-ink">{off.code}</p>
                    <p className="text-muted">{off.description}</p>
                    {!off.eligible && off.reason && (
                      <p className="mt-0.5 font-semibold text-amber-700">{off.reason}</p>
                    )}
                  </div>
                  {off.eligible && (
                    <button
                      type="button"
                      onClick={() => {
                        setOffersModalOpen(false);
                        void patchSession({ offerCode: off.code });
                      }}
                      className="min-h-[44px] px-3 font-bold text-emerald-700"
                    >
                      {session.appliedOfferCode === off.code ? "Applied" : "Apply"}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setOffersModalOpen(false)}
              className={`${btn("secondary", "md", "w-full justify-center")} min-h-[44px]`}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Mobile sticky bottom pay bar */}
      {session && summary && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white px-4 py-3 shadow-lg lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMobileBillOpen((v) => !v)}
              className="text-left"
            >
              <span className="block text-xs text-muted">Total</span>
              <span className="text-lg font-extrabold text-ink">{formatINR(totalRs)}</span>
            </button>
            <button
              type="button"
              disabled={offline || Boolean(payDisabledReason)}
              onClick={() => handlePay()}
              className={`${btn("primary", "md", "flex-1 justify-center")} min-h-[44px]`}
            >
              {payDisabledReason ?? `Pay ${formatINR(totalRs)}`}
            </button>
          </div>
          {mobileBillOpen && (
            <p className="mt-2 text-xs text-muted">
              Items {formatINR(Math.round(summary.itemsTotalPaise / 100))} · Delivery{" "}
              {summary.deliveryFeePaise === 0
                ? "FREE"
                : formatINR(Math.round(summary.deliveryFeePaise / 100))}
            </p>
          )}
        </div>
      )}

      <PaymentStateOverlay
        state={overlay}
        onConfirmed={(orderCode) => {
          setOverlay({ kind: "idle" });
          if (session?.source === "cart") clearCart();
          navigate(`/orders/${orderCode}/confirmed?session=${session?.sessionCode ?? ""}`);
        }}
        onRetrySame={() => {
          setOverlay({ kind: "idle" });
          void handlePay();
        }}
        onTryAnother={() => {
          setOverlay({ kind: "idle" });
          setOpenCard("pay");
        }}
        onSwitchCod={() => {
          setOverlay({ kind: "idle" });
          void patchSession({ paymentMethod: "cod" });
        }}
        onConfirmNewPrice={() => {
          setOverlay({ kind: "idle" });
          void handlePay(session?.quoteVersion);
        }}
        onReviewPrice={() => setOverlay({ kind: "idle" })}
        onRehold={() => {
          setOverlay({ kind: "idle" });
          void patchSession({ rehold: true });
        }}
        onPendingTooLong={(orderCode) => setOverlay({ kind: "pending_long", orderCode })}
      />
    </TaskPage>
  );
}
