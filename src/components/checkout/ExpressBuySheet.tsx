import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  Truck,
  X,
} from "lucide-react";
import type { Product } from "@/types";
import type { PdpSelection } from "@/components/pdp/types";
import { ProductArt } from "@/components/product/ProductArt";
import { btn, inputCls, toast } from "@/components/ui/primitives";
import { formatDay, formatINR, isoDay, addDays } from "@/lib/format";
import { useAuth } from "@/store";
import { fetchAddressesApi, useCustomerAccountApi } from "@/lib/api/customer";
import { fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { loadRazorpayCheckoutScript, simulateMockPaymentApi } from "@/lib/api/checkout";
import {
  createCheckoutSessionApi,
  inlineAuthStartApi,
  inlineAuthVerifyApi,
  patchCheckoutSessionApi,
  payCheckoutSessionApi,
  verifyCheckoutSessionPaymentApi,
  type CheckoutSessionData,
} from "@/lib/api/checkoutV2";
import {
  OfflineBanner,
  PaymentStateOverlay,
  useNetworkOffline,
  type PaymentOverlayState,
} from "./PaymentStateOverlay";

const PAY_LABELS: Record<string, string> = {
  upi: "UPI (GPay / PhonePe / Paytm)",
  card: "Credit / Debit Card",
  netbanking: "Netbanking",
  wallet: "Wallets",
  cod: "Cash on Delivery",
};

export function ExpressBuySheet({
  open,
  onClose,
  product,
  skuCode,
  qty,
  weightGrams,
  variantLabel,
  selection,
  onSelectPatch,
  pincode,
  serviceable,
  isOutOfStock,
}: {
  open: boolean;
  onClose: () => void;
  product: Product;
  skuCode: string;
  qty: number;
  weightGrams?: number;
  variantLabel: string;
  selection: PdpSelection;
  onSelectPatch: (patch: Partial<PdpSelection>) => void;
  pincode: string;
  serviceable: boolean;
  isOutOfStock: boolean;
}) {
  const navigate = useNavigate();
  const offline = useNetworkOffline();
  const customerId = useAuth((s) => s.customerId);
  const setAuthCustomer = useAuth((s) => s.setCustomer);
  const addresses = useCustomerAccountApi((s) => s.addresses);

  const [session, setSession] = useState<CheckoutSessionData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activePicker, setActivePicker] = useState<null | "address" | "slot" | "payment">(null);
  const [billOpen, setBillOpen] = useState(false);
  const [slotsData, setSlotsData] = useState<
    Array<{
      date: string;
      slots: Array<{ slotCode: string; label: string; available: boolean }>;
    }>
  >([]);
  const [overlay, setOverlay] = useState<PaymentOverlayState>({ kind: "idle" });
  const [mockPopup, setMockPopup] = useState<{
    sessionCode: string;
    orderCode: string;
    gatewayOrderId: string;
    amountPaise: number;
  } | null>(null);

  // Inline auth state for guests
  const [authChannel, setAuthChannel] = useState<"phone" | "email">("phone");
  const [identifier, setIdentifier] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const needsSize = product.department === "fashion" && !selection.size;

  // Initialize session when sheet opens & signed in & pre-checks pass
  useEffect(() => {
    if (!open || !customerId || needsSize || !serviceable || isOutOfStock) return;
    let alive = true;
    setLoading(true);
    setError(null);
    void fetchAddressesApi();
    void createCheckoutSessionApi({
      source: "buy_now",
      items: [
        {
          skuCode,
          qty,
          weightGrams,
          ripeness: selection.ripeness,
          variantLabel,
        },
      ],
    }).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setSession(res.data);
      if (!res.data.addressId) setActivePicker("address");
      else if (!res.data.slotCode) setActivePicker("slot");
      else if (!res.data.paymentMethod) setActivePicker("payment");
    });
    return () => {
      alive = false;
    };
  }, [open, customerId, needsSize, serviceable, isOutOfStock, skuCode]);

  // Load slots when address pincode is known
  useEffect(() => {
    const pin = session?.address?.pincode;
    if (!open || !pin) return;
    let alive = true;
    const dates = [0, 1, 2].map((d) => isoDay(addDays(new Date(), d)));
    void Promise.all(dates.map((d) => fetchDeliverySlotsApi(pin, d))).then((results) => {
      if (!alive) return;
      setSlotsData(
        dates.map((d, i) => ({
          date: d,
          slots: results[i].ok
            ? results[i].data.map((s) => ({
                slotCode: s.id,
                label: s.label,
                available: true,
              }))
            : [],
        }))
      );
    });
    return () => {
      alive = false;
    };
  }, [open, session?.address?.pincode]);

  if (!open) return null;

  const patchSession = async (patch: Record<string, unknown>) => {
    if (!session) return;
    setError(null);
    const res = await patchCheckoutSessionApi(session.sessionCode, patch);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setSession(res.data);
    setActivePicker(null);
  };

  const handleInlineSendOtp = async () => {
    setAuthBusy(true);
    setError(null);
    const res = await inlineAuthStartApi({ channel: authChannel, identifier });
    setAuthBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setOtpSent(true);
    toast("Verification code sent");
  };

  const handleInlineVerifyOtp = async () => {
    setAuthBusy(true);
    setError(null);
    const res = await inlineAuthVerifyApi({
      channel: authChannel,
      identifier,
      code: otpCode,
      source: "buy_now",
      guestItems: [
        {
          skuCode,
          qty,
          weightGrams,
          ripeness: selection.ripeness,
          variantLabel,
        },
      ],
    });
    setAuthBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setAuthCustomer(res.data.customer as never);
    if (res.data.checkoutSession) {
      setSession(res.data.checkoutSession);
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
      if (res.error.code === "PROFILE_INCOMPLETE") {
        onClose();
        navigate(`/checkout/${session.sessionCode}`);
        return;
      }
      setError(res.error.message);
      return;
    }

    const { status, orderCode, payment } = res.data;
    if (status === "converted" || status === "paid") {
      onClose();
      navigate(`/orders/${orderCode}/confirmed?session=${session.sessionCode}`, { replace: true });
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
          onClose();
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
    if (!mockPopup) return;
    const { sessionCode, orderCode, gatewayOrderId } = mockPopup;
    setMockPopup(null);
    if (outcome === "fail") {
      await simulateMockPaymentApi(orderCode, "failure");
      setOverlay({
        kind: "failed",
        message: "Simulated bank decline.",
        codAllowed: true,
      });
      return;
    }
    setOverlay({ kind: "processing", sessionCode, orderCode });
    const sim = await simulateMockPaymentApi(orderCode, "success");
    if (!sim.ok) {
      setOverlay({ kind: "failed", message: sim.error.message, codAllowed: true });
      return;
    }
    onClose();
    navigate(`/orders/${orderCode}/confirmed?session=${sessionCode}`);
  };

  const totalRs = session ? Math.round(session.quote.summary.totalPaise / 100) : 0;
  const offerSavingRs = session
    ? Math.round((session.quote.summary.offerDiscountPaise || 0) / 100)
    : 0;
  const fashionSizes =
    product.attrs.department === "fashion" ? product.attrs.sizes : [];

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 backdrop-blur-xs sm:items-stretch sm:justify-end"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Express Buy"
          onClick={(e) => e.stopPropagation()}
          className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl transition-transform duration-200 motion-reduce:transition-none sm:h-full sm:max-h-full sm:max-w-md sm:rounded-l-3xl sm:rounded-tr-none sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" /> Express Buy
              </span>
              <h2 className="text-lg font-bold text-ink">Fast 2-tap checkout</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close express buy"
              className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-4">
            <OfflineBanner />

            {/* Pre-check: Out of stock or unserviceable */}
            {(isOutOfStock || !serviceable) && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-semibold">
                  {isOutOfStock
                    ? "Currently out of stock"
                    : `We don't deliver to ${pincode} yet`}
                </p>
                <p className="mt-1 text-xs text-amber-800">
                  {isOutOfStock
                    ? "Tap below to get notified or pick another item."
                    : "Switch to a serviceable Coimbatore pincode from the header."}
                </p>
              </div>
            )}

            {/* Pre-check: Fashion size */}
            {needsSize && fashionSizes.length > 0 && (
              <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4">
                <p className="text-sm font-semibold text-ink">Choose your size first</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {fashionSizes.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onSelectPatch({ size: sz })}
                      className="min-h-[44px] min-w-[48px] rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold hover:border-emerald-600 hover:text-emerald-700"
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Guest inline OTP */}
            {!customerId && !needsSize && serviceable && !isOutOfStock && (
              <div className="space-y-3 rounded-2xl border border-stone-200 p-4">
                <p className="text-sm font-semibold text-ink">
                  Sign in with 1 code to continue
                </p>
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
                <input
                  type={authChannel === "email" ? "email" : "tel"}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={authChannel === "email" ? "you@example.com" : "10-digit mobile"}
                  className={inputCls}
                />
                {otpSent && (
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit OTP"
                    className={inputCls}
                  />
                )}
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={otpSent ? handleInlineVerifyOtp : handleInlineSendOtp}
                  className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
                >
                  {authBusy ? "Please wait…" : otpSent ? "Verify & Continue" : "Send OTP"}
                </button>
              </div>
            )}

            {loading && (
              <div className="space-y-3 py-6" aria-busy="true">
                <div className="h-16 animate-pulse rounded-2xl bg-stone-100" />
                <div className="h-14 animate-pulse rounded-2xl bg-stone-100" />
                <div className="h-14 animate-pulse rounded-2xl bg-stone-100" />
              </div>
            )}

            {error && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </p>
            )}

            {session && !loading && (
              <>
                {/* Item row */}
                <div className="flex items-center gap-3 rounded-2xl border border-stone-200 p-3">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-stone-50">
                    <ProductArt product={product} className="h-full w-full" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{product.name}</p>
                    <p className="text-xs text-muted">
                      {weightGrams
                        ? `${weightGrams >= 1000 ? `${weightGrams / 1000} kg` : `${weightGrams} g`}`
                        : selection.size || variantLabel}
                    </p>
                  </div>
                  {!weightGrams && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={(session.items[0]?.qty ?? 1) <= 1}
                        onClick={() =>
                          patchSession({
                            items: [{ skuCode, qty: Math.max(1, (session.items[0]?.qty ?? 1) - 1) }],
                          })
                        }
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-stone-200 disabled:opacity-40"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-6 text-center text-sm font-bold">
                        {session.items[0]?.qty ?? 1}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() =>
                          patchSession({
                            items: [{ skuCode, qty: (session.items[0]?.qty ?? 1) + 1 }],
                          })
                        }
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-stone-200"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Address summary + inline picker */}
                <div className="rounded-2xl border border-stone-200 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <MapPin className="h-4 w-4 shrink-0 text-emerald-700" />
                      <p className="truncate text-sm text-ink">
                        {session.address ? (
                          <>
                            Deliver to <strong>{session.address.label}</strong> ·{" "}
                            {session.address.line1}, {session.address.pincode}
                          </>
                        ) : (
                          <span className="font-medium text-amber-700">
                            Pick a delivery address
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setActivePicker(activePicker === "address" ? null : "address")
                      }
                      className="min-h-[44px] shrink-0 px-2 text-xs font-bold text-emerald-700"
                    >
                      Change
                    </button>
                  </div>
                  {activePicker === "address" && (
                    <div className="mt-3 space-y-2 border-t border-stone-100 pt-3">
                      {addresses.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => patchSession({ addressId: a.id })}
                          className={`min-h-[44px] w-full rounded-xl border p-2.5 text-left text-xs ${
                            session.addressId === a.id
                              ? "border-emerald-600 bg-emerald-50"
                              : "border-stone-200 hover:bg-stone-50"
                          }`}
                        >
                          <strong>{a.label}</strong> · {a.line1}, {a.area}, {a.pincode}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate(`/checkout/${session.sessionCode}`);
                        }}
                        className="min-h-[44px] w-full rounded-xl border border-dashed border-stone-300 text-xs font-semibold text-emerald-700"
                      >
                        + Add new address in full checkout
                      </button>
                    </div>
                  )}
                </div>

                {/* Slot summary + inline picker */}
                <div className="rounded-2xl border border-stone-200 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Truck className="h-4 w-4 shrink-0 text-emerald-700" />
                      <p className="truncate text-sm text-ink">
                        {session.slotDate && session.slotCode ? (
                          <>
                            Arrives <strong>{formatDay(session.slotDate)}</strong> ·{" "}
                            {session.slotCode}
                          </>
                        ) : (
                          <span className="font-medium text-amber-700">Pick a delivery slot</span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePicker(activePicker === "slot" ? null : "slot")}
                      className="min-h-[44px] shrink-0 px-2 text-xs font-bold text-emerald-700"
                    >
                      Change
                    </button>
                  </div>
                  {activePicker === "slot" && (
                    <div className="mt-3 space-y-2.5 border-t border-stone-100 pt-3">
                      {slotsData.slice(0, 3).map((day) => (
                        <div key={day.date}>
                          <p className="mb-1 text-xs font-semibold text-muted">
                            {formatDay(day.date)}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {day.slots.map((sl) => (
                              <button
                                key={`${day.date}-${sl.slotCode}`}
                                type="button"
                                disabled={!sl.available}
                                onClick={() =>
                                  patchSession({ slotDate: day.date, slotCode: sl.slotCode })
                                }
                                className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold ${
                                  session.slotDate === day.date && session.slotCode === sl.slotCode
                                    ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                                    : "border-stone-200 disabled:opacity-40"
                                }`}
                              >
                                {sl.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Payment summary + inline picker */}
                <div className="rounded-2xl border border-stone-200 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CreditCard className="h-4 w-4 shrink-0 text-emerald-700" />
                      <p className="truncate text-sm text-ink">
                        {session.paymentMethod ? (
                          <>Pay with {PAY_LABELS[session.paymentMethod] ?? session.paymentMethod}</>
                        ) : (
                          <span className="font-medium text-amber-700">Choose payment method</span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setActivePicker(activePicker === "payment" ? null : "payment")
                      }
                      className="min-h-[44px] shrink-0 px-2 text-xs font-bold text-emerald-700"
                    >
                      Change
                    </button>
                  </div>
                  {activePicker === "payment" && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-100 pt-3">
                      {(["upi", "card", "netbanking", "cod"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => patchSession({ paymentMethod: m })}
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold ${
                            session.paymentMethod === m
                              ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                              : "border-stone-200"
                          }`}
                        >
                          {m.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Best offer line */}
                {session.appliedOfferCode && offerSavingRs > 0 && (
                  <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      {session.appliedOfferCode} applied · you save {formatINR(offerSavingRs)}
                    </span>
                  </div>
                )}

                {/* Expandable full bill */}
                <div className="rounded-2xl bg-stone-50 p-3.5">
                  <button
                    type="button"
                    onClick={() => setBillOpen((b) => !b)}
                    className="flex min-h-[44px] w-full items-center justify-between text-sm font-bold text-ink"
                  >
                    <span>Total {formatINR(totalRs)}</span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      {billOpen ? "Hide bill" : "See full bill"}
                      {billOpen ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </span>
                  </button>
                  {billOpen && (
                    <dl className="mt-2 space-y-1 border-t border-stone-200 pt-2 text-xs text-muted">
                      <div className="flex justify-between">
                        <dt>Items total</dt>
                        <dd>{formatINR(Math.round(session.quote.summary.itemsTotalPaise / 100))}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Delivery fee</dt>
                        <dd>
                          {session.quote.summary.deliveryFeePaise === 0
                            ? "FREE"
                            : formatINR(Math.round(session.quote.summary.deliveryFeePaise / 100))}
                        </dd>
                      </div>
                      {session.quote.summary.codFeePaise > 0 && (
                        <div className="flex justify-between">
                          <dt>COD fee</dt>
                          <dd>{formatINR(Math.round(session.quote.summary.codFeePaise / 100))}</dd>
                        </div>
                      )}
                      {offerSavingRs > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <dt>Offer ({session.appliedOfferCode})</dt>
                          <dd>−{formatINR(offerSavingRs)}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>

                {/* Mock Razorpay confirmation */}
                {mockPopup && (
                  <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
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

                {session.ackLines && session.ackLines.length > 0 && (
                  <div
                    role="group"
                    aria-label="Return rules"
                    className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5"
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

                {/* Pay button */}
                <button
                  type="button"
                  disabled={
                    offline ||
                    !session.addressId ||
                    !session.slotCode ||
                    !session.paymentMethod ||
                    Boolean(session.ackRequired && !session.returnRulesAcked)
                  }
                  onClick={() => handlePay()}
                  className={`${btn("primary", "lg", "w-full justify-center text-base")} min-h-[48px]`}
                >
                  {session.paymentMethod === "cod"
                    ? `Place order · Cash ${formatINR(totalRs)}`
                    : `Pay ${formatINR(totalRs)}`}
                </button>

                <div className="flex items-center justify-between text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                    Secure payment by Razorpay
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/checkout/${session.sessionCode}`);
                    }}
                    className="font-semibold text-emerald-700 hover:underline"
                  >
                    Open full checkout
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <PaymentStateOverlay
        state={overlay}
        onConfirmed={(code) => {
          setOverlay({ kind: "idle" });
          onClose();
          navigate(`/orders/${code}/confirmed`);
        }}
        onRetrySame={() => {
          setOverlay({ kind: "idle" });
          void handlePay();
        }}
        onTryAnother={() => {
          setOverlay({ kind: "idle" });
          setActivePicker("payment");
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
        onPendingTooLong={(code) => setOverlay({ kind: "pending_long", orderCode: code })}
      />
    </>
  );
}
