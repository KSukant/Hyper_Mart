import { useHub } from "@/store/hub";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  MapPin,
  Truck,
  CreditCard,
  ClipboardCheck,
  Check,
  ChevronLeft,
  Wrench,
  Tv,
  Gift,
  Loader2,
  AlertTriangle,
  Clock,
  Snowflake,
  ShieldCheck,
  Sparkles,
  RotateCcw,
  CheckCircle2,
  Apple,
  FileText,
} from "lucide-react";
import type { SavedAddress } from "@/types";
import { TaskPage } from "@/components/layout/TaskPage";
import { CheckoutStepper } from "@/components/checkout/CheckoutStepper";
import { AddressDrawer, type AddressFormState } from "@/components/checkout/AddressDrawer";
import { ProductArt } from "@/components/product/ProductArt";
import { Field, inputCls, btn, InfoBar, Pill, EmptyState, LinkButton, toast } from "@/components/ui/primitives";
import { useCartView, variantLabel } from "@/components/cart/shared";
import { demoCustomers, paymentMethods } from "@/mocks";
import { useCart, useOrders, useAuth, type PlacedOrder } from "@/store";
import { useSignInModal } from "@/store/signInModal";
import {
  getAvailableSlots,
  getCartCharges,
  codBlockReason,
  codNeedsConfirmation,
  getDeliveryPromise,
} from "@/lib/delivery";
import { getPincodeArea, getCity, getReturnPolicy, brandName } from "@/lib/catalog";
import { formatDay, formatINR, addDays, isoDay } from "@/lib/format";
import { cn } from "@/lib/cn";
import {
  loadRazorpayCheckoutScript,
  retryOnlinePaymentApi,
  simulateMockPaymentApi,
  submitCheckout,
  verifyRazorpayPaymentApi,
  type OnlinePaymentSession,
} from "@/lib/api/checkout";
import { useCustomerAccountApi } from "@/lib/api/customer";
import { fetchServerCartApi } from "@/lib/api/cart";
import { fetchMyOrderDetailApi } from "@/lib/api/customerOrders";
import { connectCustomerSse } from "@/lib/api/notifications";
import { isApiDataSource } from "@/lib/api/http";
import { checkPincodeApi, useCatalogApiCache } from "@/lib/api/catalogue";
import { getProducePieceCount } from "@/lib/groceryDescriptions";

const STEPS = [
  { k: "address", l: "Address", stepNum: 1 },
  { k: "delivery", l: "Delivery", stepNum: 2 },
  { k: "review", l: "Review", stepNum: 3 },
  { k: "payment", l: "Payment", stepNum: 4 },
  { k: "confirmation", l: "Confirmation", stepNum: 5 },
] as const;

type Pay = (typeof paymentMethods)[number]["id"];

export default function Checkout() {
  const navigate = useNavigate();
  const v = useCartView();
  const clear = useCart((s) => s.clear);
  const addOrder = useOrders((s) => s.addOrder);
  const customerId = useAuth((s) => s.customerId);
  const authCustomer = useAuth((s) => s.customer);
  const sessionRestored = useAuth((s) => s.sessionRestored);
  const openSignInModal = useSignInModal((s) => s.openSignInModal);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (isApiDataSource() && sessionRestored && !customerId) {
      openSignInModal({ reason: "Sign in to continue to checkout" });
    }
  }, [sessionRestored, customerId, openSignInModal]);

  const profileIncomplete = isApiDataSource() && Boolean(customerId) && authCustomer?.profileCompleted === false;

  const apiAddresses = useCustomerAccountApi((s) => s.addresses);
  const demo = isApiDataSource() ? apiAddresses : demoCustomers[0].addresses;
  const [addr, setAddr] = useState<SavedAddress | null>(demo[0] ?? null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<AddressFormState>({
    label: "Home",
    name: "",
    phone: "",
    line1: "",
    area: "",
    landmark: "",
    pincode: v.area.pincode,
    building: "apartment",
    floor: "",
    lift: true,
    gate: "",
    doorstep: false,
    note: "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const [deliveryErr, setDeliveryErr] = useState<string | null>(null);
  const [stepBanner, setStepBanner] = useState<string | null>(null);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [slots, setSlots] = useState<Record<string, { date: string; slot: string }>>({});
  const [install, setInstall] = useState("");
  const [gift, setGift] = useState<{ on: boolean; name: string; msg: string; hide: boolean }>({
    on: false,
    name: "",
    msg: "",
    hide: true,
  });
  const [pay, setPay] = useState<Pay>("upi");
  const [upi, setUpi] = useState("");
  const [ack, setAck] = useState(true);
  const [state, setState] = useState<"idle" | "processing" | "failed" | "pending" | "done">("idle");
  // All hooks above the early returns below (the cart can fill in after the first render).
  const [errorMessage, setErrorMessage] = useState("");
  const [mockSession, setMockSession] = useState<OnlinePaymentSession | null>(null);
  const [pendingOrderCode, setPendingOrderCode] = useState<string | null>(null);
  const [pendingDeadlineMs, setPendingDeadlineMs] = useState<number | null>(null);
  const [paymentTimedOut, setPaymentTimedOut] = useState(false);
  const [cartSyncDone, setCartSyncDone] = useState(!isApiDataSource());
  const [confirmedTotal, setConfirmedTotal] = useState<number | null>(null);

  useEffect(() => {
    if (!isApiDataSource()) {
      setCartSyncDone(true);
      return;
    }
    if (!sessionRestored) return;
    if (!customerId || v.valid.length > 0) {
      setCartSyncDone(true);
      return;
    }
    let active = true;
    void fetchServerCartApi(v.area.pincode).finally(() => {
      if (active) setCartSyncDone(true);
    });
    return () => {
      active = false;
    };
  }, [sessionRestored, customerId, v.valid.length, v.area.pincode]);

  useEffect(() => {
    if (!cartSyncDone) return;
    if (state !== "idle" || mockSession || pendingOrderCode) return;
    if (v.valid.length === 0 || v.charges.total <= 0) {
      toast("Your cart is empty. Add items before checking out.");
      navigate("/cart", { replace: true });
    }
  }, [cartSyncDone, v.valid.length, v.charges.total, state, mockSession, pendingOrderCode, navigate]);

  useEffect(() => {
    if (state !== "pending" || !pendingOrderCode || !isApiDataSource()) return;
    let active = true;

    const checkOrderResult = async () => {
      if (!active) return;
      const timedOutNow = pendingDeadlineMs != null && Date.now() >= pendingDeadlineMs;
      const res = await fetchMyOrderDetailApi(pendingOrderCode, customerId ?? "");
      if (!active) return;

      if (res.ok) {
        const o = res.data.hm;
        if (o.paymentStatus === "successful" || (o.status !== "placed" && o.status !== "cancelled")) {
          setState("idle");
          setPaymentTimedOut(false);
          clear();
          toast("Order placed successfully!", `/orders/${pendingOrderCode}`, "View order");
          navigate(`/checkout/confirmation/${pendingOrderCode}`);
          return;
        }
        if (o.status === "cancelled") {
          setState("failed");
          setPaymentTimedOut(true);
          setMockSession(null);
          setErrorMessage("Payment timed out, order cancelled, stock released.");
          return;
        }
        if (o.paymentStatus === "failed") {
          setState("failed");
          setErrorMessage("Payment failed. You can retry within the 15-minute window.");
          return;
        }
      }

      if (timedOutNow) {
        setState("failed");
        setPaymentTimedOut(true);
        setMockSession(null);
        setErrorMessage("Payment timed out, order cancelled, stock released.");
      }
    };

    const disconnectSse = connectCustomerSse(() => {
      void checkOrderResult();
    });
    const pollTimer = window.setInterval(() => {
      void checkOrderResult();
    }, 3000);
    const remainingMs = pendingDeadlineMs != null ? Math.max(0, pendingDeadlineMs - Date.now()) : 15 * 60 * 1000;
    const timeoutTimer = window.setTimeout(() => {
      void checkOrderResult();
    }, remainingMs);

    return () => {
      active = false;
      disconnectSse();
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
    };
  }, [state, pendingOrderCode, pendingDeadlineMs, customerId, clear, navigate]);

  // Api mode: ask the backend whether cash on delivery is allowed at the pincode this order goes to.
  const payPin = addr?.pincode ?? v.area.pincode;
  const askedArea = useCatalogApiCache((c) => c.pincodeCache[payPin]);
  useEffect(() => {
    if (!isApiDataSource() || !/^\d{6}$/.test(payPin)) return;
    if (askedArea?.codAvailable === undefined) void checkPincodeApi(payPin);
  }, [payPin, askedArea?.codAvailable]);

  const items = v.valid.map((l) => l.it);
  const hasFood = v.valid.some((l) => l.p.attrs.department === "food");
  const hasFashion = v.valid.some((l) => l.p.attrs.department === "fashion");
  const hasElectronics = v.valid.some((l) => l.p.attrs.department === "electronics");
  const isFashionOnly = hasFashion && !hasFood && !hasElectronics;
  const isElectronicsOnly = hasElectronics && !hasFood && !hasFashion;
  const needsAccess = v.valid.some((l) =>
    l.p.handling.some((h) => h === "heavy" || h === "two_person")
  );
  const needsInstall = v.valid.some(
    (l) => l.p.attrs.department === "electronics" && l.p.attrs.installation
  );
  const base = getCartCharges(items, v.area, v.cityId, v.isMember, v.now, { giftWrap: gift.on });
  const pinCodReason =
    isApiDataSource() && askedArea?.codAvailable === false
      ? askedArea.codReason || "Cash on delivery is not available for this pincode."
      : null;
  const codReason = codBlockReason(items, base.total, v.cityId, v.now) ?? pinCodReason;
  const charges = getCartCharges(items, v.area, v.cityId, v.isMember, v.now, {
    cod: pay === "cod",
    giftWrap: gift.on,
  });

  const shipments = [...v.groups.entries()].map(([label, ls]) => {
    const first = getDeliveryPromise(ls[0].p, v.area, new Date(v.now));
    const start = first.date ?? isoDay(new Date(v.now));
    const dates = [0, 1, 2].map((n) =>
      isoDay(addDays(new Date(start + "T12:00:00+05:30"), n))
    );
    return { label, ls, dates };
  });

  const saveNewAddress = () => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 2) e.name = "Enter the recipient's name";
    if (!/^[6-9]\d{9}$/.test(form.phone)) e.phone = "Enter a 10-digit mobile number";
    if (form.line1.trim().length < 4) e.line1 = "Enter house/flat and building";
    if (form.area.trim().length < 2) e.area = "Enter the area";
    const a = getPincodeArea(form.pincode);
    if (!/^\d{6}$/.test(form.pincode)) e.pincode = "Enter a 6-digit pincode";
    else if (!a.serviceable) e.pincode = `We don't deliver to ${form.pincode} yet`;
    else if (a.cityId !== v.cityId)
      e.pincode = `This pincode is in ${getCity(a.cityId)?.name}. Your cart is priced for ${v.city.name} — change your delivery city from the header first.`;
    setErr(e);
    if (Object.keys(e).length) return;
    setAddr({
      id: "new",
      label: form.label,
      name: form.name,
      phone: "+91 " + form.phone,
      line1: form.line1,
      landmark: form.landmark,
      area: form.area,
      city: v.city.name,
      state: v.city.state,
      pincode: form.pincode,
      access: {
        buildingType: form.building as "apartment",
        floor: form.floor ? Number(form.floor) : undefined,
        lift: form.lift,
        gateNote: form.gate || undefined,
        doorstepHandover: form.doorstep,
        accessibilityNote: form.note || undefined,
      },
    });
    setDrawerOpen(false);
    setStepBanner(null);
    setStep(1);
  };

  const saveAddress = () => {
    if (addr && getPincodeArea(addr.pincode).serviceable) {
      setStepBanner(null);
      setStep(1);
      return;
    }
    saveNewAddress();
  };

  const addressValid = Boolean(addr && getPincodeArea(addr.pincode).serviceable);
  const deliverySlotsValid = shipments.every((s) => Boolean(slots[s.label]?.date && slots[s.label]?.slot));
  const deliveryOk =
    deliverySlotsValid &&
    (!needsInstall || Boolean(install)) &&
    (!gift.on || (Boolean(gift.name.trim()) && gift.msg.length <= 150));

  const canEnterStep = (target: number) => {
    if (target <= 0) return true;
    if (target === 1) return addressValid;
    if (target === 2) return addressValid && deliveryOk;
    if (target === 3) return addressValid && deliveryOk && reviewConfirmed;
    return false;
  };

  const goToStep = (target: number) => {
    if (target <= step) {
      setStepBanner(null);
      setStep(target);
      return;
    }
    if (!addressValid) {
      setStepBanner("Select or add a valid, serviceable delivery address to continue.");
      setStep(0);
      return;
    }
    if (target >= 2 && !deliveryOk) {
      setStepBanner("Choose a delivery slot to continue");
      setDeliveryErr("Choose a delivery slot to continue");
      setStep(1);
      return;
    }
    if (target >= 3 && !reviewConfirmed) {
      setStepBanner("Review your order and confirm before payment.");
      setStep(2);
      return;
    }
    setStepBanner(null);
    setStep(target);
  };

  useEffect(() => {
    if (step === 1 && !addressValid) setStep(0);
    else if (step === 2 && (!addressValid || !deliveryOk)) setStep(addressValid ? 1 : 0);
    else if (step === 3 && (!addressValid || !deliveryOk || !reviewConfirmed)) {
      setStep(!addressValid ? 0 : !deliveryOk ? 1 : 2);
    }
  }, [step, addressValid, deliveryOk, reviewConfirmed]);

  const openRazorpayPopup = async (session: OnlinePaymentSession): Promise<boolean> => {
    const loaded = await loadRazorpayCheckoutScript();
    const Rzp = (
      window as unknown as {
        Razorpay?: new (opts: Record<string, unknown>) => {
          open: () => void;
          on?: (event: string, cb: (resp: { error?: { description?: string } }) => void) => void;
        };
      }
    ).Razorpay;
    if (!loaded || !Rzp || !session.keyId) return false;

    const rzp = new Rzp({
      key: session.keyId,
      amount: session.amountPaise,
      currency: "INR",
      name: "HyperMart",
      order_id: session.gatewayOrderId,
      prefill: session.prefill,
      modal: {
        ondismiss: () => {
          setState((prev) => (prev === "pending" ? "failed" : prev));
          setErrorMessage((prev) =>
            prev || "Payment popup closed before completion. You can retry within 15 minutes."
          );
        },
      },
      handler: async (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        const ver = await verifyRazorpayPaymentApi({
          gatewayOrderId: resp.razorpay_order_id,
          gatewayPaymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
        });
        if (ver.ok) {
          setState("idle");
          clear();
          toast("Order placed successfully!", `/orders/${session.orderCode}`, "View order");
          navigate(`/checkout/confirmation/${session.orderCode}`);
        } else {
          setState("failed");
          setErrorMessage(ver.error.message);
          toast(ver.error.message);
        }
      },
    });
    rzp.on?.("payment.failed", (resp) => {
      setState("failed");
      setErrorMessage(
        resp?.error?.description || "Payment failed at bank. You can retry within 15 minutes."
      );
    });
    rzp.open();
    return true;
  };

  const payOk =
    profileIncomplete
      ? false
      : pay === "cod"
        ? !codReason
        : isApiDataSource()
          ? true
          : pay === "upi"
            ? upi.trim().length >= 3
            : true;

  const place = async () => {
    if (state === "processing") return;
    if (profileIncomplete) {
      toast("Complete your account profile in My Account before checking out.", "/account", "Complete profile");
      navigate("/account");
      return;
    }
    if (v.valid.length === 0 || charges.total <= 0) {
      toast("Your cart is empty. Add items before checking out.");
      navigate("/cart", { replace: true });
      return;
    }
    if (!addr || !addressValid) {
      setStepBanner("Select or add a valid, serviceable delivery address to continue.");
      setStep(0);
      return;
    }
    if (!deliveryOk) {
      setDeliveryErr("Choose a delivery slot to continue");
      setStepBanner("Choose a delivery slot to continue");
      setStep(1);
      return;
    }
    setState("processing");
    setErrorMessage("");

    try {
      const data = await submitCheckout({
        items,
        pincode: v.area.pincode,
        cityId: v.cityId,
        isMember: v.isMember,
        paymentMethod: pay,
        upiId: upi,
        address: addr!,
        slot: {
          date: slots[shipments[0]?.label]?.date ?? shipments[0]?.dates[0] ?? isoDay(new Date()),
          slotId: slots[shipments[0]?.label]?.slot ?? "s1",
        },
        gift: gift.on ? { recipientName: gift.name, message: gift.msg, hidePrice: gift.hide } : undefined,
        installationSlot: install || undefined,
        expectedPayable: confirmedTotal ?? charges.total,
      });

      if (!data.ok) {
        setState("failed");
        if (data.errorCode === "PRICE_CHANGED" && data.newPayableRupees != null) {
          setConfirmedTotal(data.newPayableRupees);
          const msg = `Price updated to ${formatINR(data.newPayableRupees)}. Click again to confirm.`;
          setErrorMessage(msg);
          toast(msg);
          return;
        }
        const errText = data.error || "Payment verification failed. Please try again.";
        setErrorMessage(errText);
        toast(errText);
        return;
      }

      if (data.paymentSession) {
        setMockSession(data.paymentSession);
        setPendingOrderCode(data.paymentSession.orderCode);
        setPendingDeadlineMs(Date.now() + 15 * 60 * 1000);
        setPaymentTimedOut(false);
        setState("pending");
        if (data.paymentSession.paymentMode === "razorpay") {
          const opened = await openRazorpayPopup(data.paymentSession);
          if (!opened) {
            setState("failed");
            setErrorMessage("Could not load Razorpay Checkout. Please retry.");
          }
        }
        return;
      }

      if (data.paymentStatus === "pending") {
        setPendingOrderCode(data.order.id);
        setPendingDeadlineMs(Date.now() + 15 * 60 * 1000);
        setPaymentTimedOut(false);
        setState("pending");
        if (!isApiDataSource()) {
          clear();
          toast("Payment pending bank confirmation", `/orders/${data.order.id}`, "View order");
          navigate(`/orders/${data.order.id}`);
        }
        return;
      }

      // Successful order placement (already stored & reserved in useHm via submitCheckout)
      setState("done");
      clear();
      toast("Order placed successfully!", `/orders/${data.order.id}`, "View order");
      navigate(`/checkout/confirmation/${data.order.id}`);
    } catch (err: unknown) {
      setState("failed");
      const msg = err instanceof Error ? err.message : "Network error during checkout verification";
      setErrorMessage(msg);
      toast(msg);
    }
  };

  const groceryItems = v.valid.filter((l) => l.p.department === "food");
  const fashionItems = v.valid.filter((l) => l.p.department === "fashion");
  const electronicsItems = v.valid.filter((l) => l.p.department === "electronics");
  const otherItems = v.valid.filter((l) => l.p.department !== "food");

  if ((v.valid.length === 0 || v.charges.total <= 0) && state === "idle" && !mockSession && !pendingOrderCode) {
    return (
      <TaskPage crumbs={[{ label: "Cart", href: "/cart" }, { label: "Checkout" }]}>
        <EmptyState
          icon={<Truck className="h-7 w-7" />}
          title="Your cart is empty"
          action={<LinkButton href="/cart">Back to cart</LinkButton>}
        >
          <p className="text-sm text-muted">Add items to your cart before checking out.</p>
        </EmptyState>
      </TaskPage>
    );
  }

  if (v.charges.belowMinimum > 0 && state === "idle") {
    return (
      <TaskPage crumbs={[{ label: "Cart", href: "/cart" }, { label: "Checkout" }]}>
        <EmptyState
          icon={<AlertTriangle className="h-7 w-7" />}
          title={`Add ${formatINR(v.charges.belowMinimum)} more to place an order`}
          action={<LinkButton href="/cart">Back to cart</LinkButton>}
        >
          <p className="text-sm text-muted">The minimum order is ₹99.</p>
        </EmptyState>
      </TaskPage>
    );
  }

  if (isApiDataSource() && !customerId) {
    return (
      <TaskPage crumbs={[{ label: "Cart", href: "/cart" }, { label: "Checkout" }]}>
        <div className="mx-auto my-8 max-w-md rounded-3xl border border-line bg-white p-8 text-center shadow-card">
          <h1 className="font-display text-xl font-black text-ink">Sign in to continue to checkout</h1>
          <p className="mt-2 text-xs text-muted">
            {sessionRestored
              ? "Please sign in with your mobile number to access your saved addresses, delivery slots, and payment."
              : "Checking your session…"}
          </p>
          <button
            type="button"
            onClick={() => openSignInModal({ reason: "Sign in to continue to checkout" })}
            className="mt-5 w-full rounded-xl bg-primary py-3 text-xs font-extrabold text-white shadow-sm transition hover:bg-primary-dark"
          >
            Sign in with Mobile OTP
          </button>
        </div>
        <AddressDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        form={form}
        setForm={setForm}
        errors={err}
        cartCityId={v.cityId}
        cartCityName={v.city.name}
        onSave={saveNewAddress}
      />
    </TaskPage>
    );
  }

  return (
    <TaskPage crumbs={[{ label: "Cart", href: "/cart" }, { label: "Checkout" }]}>
      {stepBanner && (
        <div role="alert" className="mb-4 flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{stepBanner}</span>
        </div>
      )}
      <CheckoutStepper
        steps={STEPS}
        currentStep={step}
        canEnterStep={canEnterStep}
        onSelectStep={goToStep}
        completedSummaries={[
          ...(step > 0 && addr
            ? [{ step: 0, label: "Deliver to", text: `${addr.name} · ${addr.line1}, ${addr.pincode}` }]
            : []),
          ...(step > 1 && shipments[0] && slots[shipments[0].label]?.slot
            ? [{
                step: 1,
                label: "Slot",
                text: `${slots[shipments[0].label].date} · ${slots[shipments[0].label].slot}`,
              }]
            : []),
        ]}
      />

      {/* Main Title & Subtitle */}
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">
          {step === 2 ? "Review your order" : "Checkout"}
        </h1>
        <p className="mt-1 text-xs text-muted sm:text-sm">
          One checkout for everything in your cart — groceries, fashion, beauty, and electronics.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12 pb-28 lg:pb-0">
        <div className="lg:col-span-8 space-y-5">
          {/* STEP 0: ADDRESS */}
          {step === 0 && (
            <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-extrabold text-ink">Where should we deliver?</h2>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary-tint/50 px-3.5 py-2 text-xs font-extrabold text-primary hover:bg-primary-tint transition cursor-pointer"
                >
                  + Add new address
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {demo
                  .filter((d) => getPincodeArea(d.pincode).cityId === v.cityId)
                  .map((d) => {
                    const pinInfo = getPincodeArea(d.pincode);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setAddr(d);
                          setStepBanner(null);
                        }}
                        className={cn(
                          "rounded-2xl p-4 text-left text-sm ring-1 transition cursor-pointer",
                          addr?.id === d.id
                            ? "bg-primary-tint ring-2 ring-primary"
                            : "ring-line hover:ring-primary/50"
                        )}
                      >
                        <div className="mb-2 flex flex-wrap items-center gap-1.5">
                          <Pill tone="white">{d.label}</Pill>
                          {pinInfo.serviceable ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              {pinInfo.codAvailable ? "COD & Online" : "Online only"}
                            </span>
                          ) : (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                              Not serviceable
                            </span>
                          )}
                        </div>
                        <p className="font-bold text-ink">{d.name}</p>
                        <p className="text-muted text-xs mt-1">
                          {d.line1}, {d.area}, {d.city} {d.pincode}
                        </p>
                      </button>
                    );
                  })}
              </div>
              <button
                onClick={() => setAddr(null)}
                className={cn(
                  "w-full rounded-2xl p-3 text-left text-sm font-bold ring-1",
                  !addr ? "bg-primary-tint ring-2 ring-primary" : "ring-line"
                )}
              >
                + Add a new address
              </button>
              {/* Full-width address map pin banner */}
              <div className="flex items-center gap-2.5 rounded-2xl border border-primary/30 bg-primary-soft p-3.5 text-xs text-primary font-bold">
                <MapPin className="h-4 w-4 shrink-0 text-primary" />
                <div className="min-w-0">
                  <span className="block text-ink font-bold">Delivery Location Pinned</span>
                  <span className="text-muted font-normal">{v.area.pincode} · {v.city.name}</span>
                </div>
              </div>

              {!addr && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Full name" error={err.name}>
                    <input
                      name="name"
                      type="text"
                      autoComplete="name"
                      className={inputCls}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                    />
                  </Field>
                  <Field label="Mobile number" error={err.phone}>
                    <div className="flex">
                      <span className="grid place-items-center rounded-l-xl border border-r-0 border-line bg-bg px-3 text-sm">
                        +91
                      </span>
                      <input
                        name="tel"
                        type="tel"
                        autoComplete="tel"
                        inputMode="numeric"
                        className={cn(inputCls, "rounded-l-none")}
                        value={form.phone}
                        onChange={(e) =>
                          setForm({ ...form, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })
                        }
                      />
                    </div>
                  </Field>
                  <Field label="House / flat and building" error={err.line1}>
                    <input
                      name="address-line1"
                      type="text"
                      autoComplete="address-line1"
                      className={inputCls}
                      value={form.line1}
                      onChange={(e) => setForm({ ...form, line1: e.target.value })}
                    />
                  </Field>
                  <Field label="Area" error={err.area}>
                    <input
                      name="address-level2"
                      type="text"
                      autoComplete="address-level2"
                      className={inputCls}
                      value={form.area}
                      onChange={(e) => setForm({ ...form, area: e.target.value })}
                    />
                  </Field>
                  <Field label="Pincode" error={err.pincode}>
                    <input
                      name="postal-code"
                      type="text"
                      autoComplete="postal-code"
                      inputMode="numeric"
                      maxLength={6}
                      className={inputCls}
                      value={form.pincode}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          pincode: e.target.value.replace(/\D/g, "").slice(0, 6),
                        })
                      }
                    />
                  </Field>
                </div>
              )}
              <button
                className="w-full min-h-[44px] rounded-2xl bg-[#17201B] py-3.5 text-xs font-bold text-white shadow transition hover:bg-black cursor-pointer"
                onClick={saveAddress}
              >
                Continue to delivery
              </button>
            </div>
          )}

          {/* STEP 1: DELIVERY */}
          {step === 1 && (
            <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm sm:p-6 space-y-5">
              <h2 className="text-lg font-extrabold text-ink">Choose delivery slots</h2>
              {shipments.map((s) => {
                const date = slots[s.label]?.date ?? s.dates[0];
                return (
                  <div key={s.label} className="rounded-2xl border border-line p-4 space-y-3">
                    <div className="flex items-center gap-2 font-bold text-sm text-ink">
                      <Truck className="h-4 w-4 text-primary" />
                      <span>{s.label}</span>
                    </div>
                    <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                      {s.dates.map((d) => (
                        <button
                          key={d}
                          onClick={() => setSlots({ ...slots, [s.label]: { date: d, slot: "" } })}
                          className={cn(
                            "flex min-h-[44px] shrink-0 items-center justify-center rounded-xl px-4 py-2 text-xs font-semibold ring-1 transition cursor-pointer whitespace-nowrap",
                            date === d ? "bg-primary text-white ring-primary font-bold" : "ring-line bg-white hover:bg-neutral-50"
                          )}
                        >
                          {d === isoDay(new Date()) ? "Today" : formatDay(d)}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 sm:grid sm:grid-cols-3">
                      {getAvailableSlots(
                        s.ls.map((l) => l.p),
                        v.area,
                        date,
                        new Date()
                      ).map((sl) => (
                        <button
                          key={sl.id}
                          onClick={() =>
                            setSlots({ ...slots, [s.label]: { date, slot: sl.id } })
                          }
                          className={cn(
                            "flex min-h-[44px] shrink-0 items-center justify-center rounded-xl px-3.5 py-2.5 text-xs font-semibold ring-1 transition cursor-pointer whitespace-nowrap",
                            slots[s.label]?.slot === sl.id
                              ? "bg-primary-tint text-primary ring-2 ring-primary font-bold"
                              : "ring-line bg-white hover:bg-neutral-50"
                          )}
                        >
                          <Clock className="mr-1.5 inline h-3.5 w-3.5" />
                          {sl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {needsInstall && (
                <div className="rounded-2xl border border-[#ADC9EB] bg-[#EDF4FD]/60 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F1E36]">
                    <Wrench className="h-4 w-4 text-[#1D4E89]" />
                    <span>Electronics installation slot</span>
                  </div>
                  <p className="text-xs text-muted">
                    Choose when our technician should visit for setup &amp; demo.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {[
                      "Next day 9 AM – 12 PM",
                      "Next day 2 PM – 5 PM",
                      "Self-install (no visit)",
                    ].map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setInstall(opt);
                          setDeliveryErr(null);
                          setStepBanner(null);
                        }}
                        className={cn(
                          "rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer",
                          install === opt
                            ? "bg-[#1D4E89] text-white border-[#1D4E89]"
                            : "bg-white text-[#0F1E36] border-[#ADC9EB] hover:bg-white/80"
                        )}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex gap-3">
                <button
                  type="button"
                  className="rounded-2xl border border-line px-5 py-3 text-xs font-bold text-ink"
                  onClick={() => setStep(0)}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="flex-1 rounded-2xl bg-[#17201B] py-3 text-xs font-bold text-white shadow cursor-pointer"
                  onClick={() => {
                    if (!deliverySlotsValid) {
                      setDeliveryErr("Choose a delivery slot to continue");
                      setStepBanner("Choose a delivery slot to continue");
                      return;
                    }
                    if (needsInstall && !install) {
                      setDeliveryErr("Choose an installation slot to continue");
                      setStepBanner("Choose an installation slot to continue");
                      return;
                    }
                    setDeliveryErr(null);
                    setStepBanner(null);
                    setStep(2);
                  }}
                >
                  Continue to review
                </button>
              </div>
              {deliveryErr && (
                <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                  {deliveryErr}
                </div>
              )}
            </div>
          )}

          {/* ── STEP 2: REVIEW (EXACT MATCH FOR SCREEN 8) ── */}
          {step === 2 && (
            <div className="space-y-4">
              {/* Card 1: Delivery Details */}
              <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Truck className="h-4 w-4 text-ink" />
                    <h2 className="text-sm font-extrabold text-ink sm:text-base">
                      Delivery details
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-bold text-muted hover:text-ink"
                  >
                    Edit &rsaquo;
                  </button>
                </div>

                <div className="grid gap-4 rounded-2xl bg-bg/40 p-4 text-xs sm:grid-cols-3">
                  <div>
                    <span className="block font-medium text-muted">Delivery address</span>
                    <strong className="mt-1 block font-bold text-ink leading-relaxed">
                      {addr
                        ? `${addr.line1}, ${addr.area}, ${addr.city}, ${addr.pincode}`
                        : "12 Green Park Road, Apartment 4B, Bengaluru, 560001"}
                    </strong>
                  </div>

                  <div>
                    <span className="block font-medium text-muted">Delivery slot</span>
                    <strong className="mt-1 block font-bold text-ink">
                      Tomorrow, 10:00 AM – 12:00 PM
                    </strong>
                    <span className="mt-0.5 block text-[11px] text-muted">
                      {isFashionOnly
                        ? "Wardrobe-safe protective courier delivery"
                        : "Cold-chain delivery (keeps it fresh)"}
                    </span>
                  </div>

                  <div>
                    <span className="block font-medium text-muted">{isFashionOnly ? "Packaging standard" : "Delivered fresh"}</span>
                    <strong className="mt-1 block font-bold text-ink flex items-center gap-1">
                      {isFashionOnly ? (
                        <>
                          <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                          <span>Wardrobe dust bag protective fold</span>
                        </>
                      ) : (
                        <>
                          <Snowflake className="h-3.5 w-3.5 text-sky-600" />
                          <span>in 4–6 days of shelf life</span>
                        </>
                      )}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Card 2: Grocery items (1) */}
              {groceryItems.length > 0 && (
                <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Apple className="h-4 w-4 text-food" />
                      <h2 className="text-sm font-extrabold text-ink sm:text-base">
                        Grocery items ({groceryItems.length})
                      </h2>
                    </div>
                    <Link to="/cart" className="text-xs font-bold text-muted hover:text-ink">
                      Edit &rsaquo;
                    </Link>
                  </div>

                  <div className="divide-y divide-line/60">
                    {groceryItems.map((l) => (
                      <div
                        key={l.key}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3 first:pt-0"
                      >
                        <div className="flex items-start gap-3.5">
                          <ProductArt product={l.p} className="h-16 w-16 rounded-2xl shrink-0" />
                          <div className="space-y-1.5">
                            <h3 className="font-extrabold text-sm text-ink">{l.p.name}</h3>
                            <p className="text-xs text-muted">
                              {l.p.highlights?.[0] ?? "Juicy, fresh and naturally nutritious."}
                            </p>

                            {/* Attribute Pills Matching Screen 8 */}
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                <ShieldCheck className="h-3 w-3 text-emerald-700" />
                                <span>Grade {l.it.grade ?? "A"}</span>
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                <Sparkles className="h-3 w-3 text-emerald-700" />
                                <span>
                                  {l.it.ripeness === "raw"
                                    ? "Raw"
                                    : l.it.ripeness === "very_ripe"
                                    ? "Very ripe"
                                    : "Ready to eat"}
                                </span>
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                <Snowflake className="h-3 w-3 text-sky-600" />
                                <span>Cold-chain delivery</span>
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                <Clock className="h-3 w-3 text-muted" />
                                <span>4–6 days shelf life</span>
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                <RotateCcw className="h-3 w-3 text-ink" />
                                <span>
                                  {l.it.substitution === "skip"
                                    ? "Skip and refund"
                                    : l.it.substitution === "similar"
                                    ? "Allow similar"
                                    : "Ask before replacing"}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Price & Weight on Right */}
                        <div className="text-left sm:text-right shrink-0 text-xs">
                          {(() => {
                            const byWeight =
                              l.p.attrs.department === "food" && Boolean(l.p.attrs.soldByWeight);
                            const wg = byWeight
                              ? (l.it.weightGrams ?? Math.round(l.it.qty * 1000))
                              : 0;
                            const est = byWeight
                              ? Math.round(l.price.finalPrice * (wg / 1000))
                              : l.price.finalPrice * l.it.qty;
                            return (
                              <>
                                <p className="font-display text-lg font-extrabold text-ink tabular">
                                  {byWeight ? "est. " : ""}₹ {est}
                                </p>
                                {byWeight ? (
                                  <>
                                    <p className="text-muted tabular">
                                      ₹ {l.price.finalPrice}/kg
                                    </p>
                                    <p className="mt-1 text-muted">
                                      Ordered weight:{" "}
                                      <span className="font-bold text-ink">
                                        {wg < 1000 ? `${wg} g` : `${+(wg / 1000).toFixed(2)} kg`}
                                      </span>
                                    </p>
                                  </>
                                ) : (
                                  <p className="mt-1 text-muted">
                                    Qty: <span className="font-bold text-ink">{l.it.qty}</span>
                                  </p>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Card 2b: Fashion items */}
              {fashionItems.length > 0 && (
                <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#085A2E]" />
                      <h2 className="text-sm font-extrabold text-ink sm:text-base">
                        Fashion &amp; Apparel items ({fashionItems.length})
                      </h2>
                    </div>
                    <Link to="/cart" className="text-xs font-bold text-muted hover:text-ink">
                      Edit &rsaquo;
                    </Link>
                  </div>

                  <div className="divide-y divide-line/60">
                    {fashionItems.map((l) => {
                      const sz = l.it.variantKey ? l.it.variantKey.split("|")[0] : undefined;
                      const col = l.it.variantKey ? l.it.variantKey.split("|")[1] : undefined;
                      const isRental = !!l.it.rental;
                      return (
                        <div
                          key={l.key}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3 first:pt-0"
                        >
                          <div className="flex items-start gap-3.5">
                            <ProductArt product={l.p} className="h-16 w-16 rounded-2xl shrink-0" />
                            <div className="space-y-1.5">
                              <h3 className="font-extrabold text-sm text-ink">{l.p.name}</h3>
                              <p className="text-xs text-muted">
                                {l.p.highlights?.[0] ?? "Handcrafted authentic apparel."}
                              </p>

                              {/* Fashion Attribute Pills */}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                {col && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                    <span>Colour: {col}</span>
                                  </span>
                                )}

                                {sz && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                    <span>Size: {sz}</span>
                                  </span>
                                )}

                                {isRental ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#085A2E]/30 bg-[#F0F8EC] px-2.5 py-0.5 text-[11px] font-bold text-[#085A2E]">
                                    <Sparkles className="h-3 w-3 text-[#085A2E]" />
                                    <span>{l.it.rental?.durationDays}-Day Occasion Rental</span>
                                  </span>
                                ) : (
                                  <>
                                    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                      <Sparkles className="h-3 w-3 text-amber-600" />
                                      <span>Wardrobe packaging</span>
                                    </span>

                                    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                      <RotateCcw className="h-3 w-3 text-ink" />
                                      <span>7-day exchange</span>
                                    </span>
                                  </>
                                )}
                              </div>

                              {l.it.rental && (
                                <div className="mt-1.5 rounded-xl bg-[#F0F8EC] border border-[#DCEDD2] p-2 text-xs text-[#14532D]">
                                  <span>Pickup on return date: <b>{l.it.rental.returnDate}</b> · Deposit ₹{l.it.rental.deposit} refunded in 24h</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Price on Right */}
                          <div className="text-left sm:text-right shrink-0 text-xs">
                            <p className="font-display text-lg font-extrabold text-ink tabular">
                              ₹ {l.it.rental ? (l.it.rental.totalRentalFee + l.it.rental.deposit) * l.it.qty : l.price.finalPrice * l.it.qty}
                            </p>
                            <p className="text-muted tabular">
                              {l.it.rental ? "Rental + Deposit" : `Qty: ${l.it.qty}`}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Card 2c: Electronics items */}
              {electronicsItems.length > 0 && (
                <div className="rounded-3xl border border-[#DCEDD2] bg-white p-5 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Tv className="h-4 w-4 text-[#085A2E]" />
                      <h2 className="text-sm font-extrabold text-ink sm:text-base">
                        Electronics &amp; Appliances items ({electronicsItems.length})
                      </h2>
                    </div>
                    <Link to="/cart" className="text-xs font-bold text-[#085A2E] hover:underline">
                      Edit &rsaquo;
                    </Link>
                  </div>

                  <div className="divide-y divide-[#DCEDD2]/60">
                    {electronicsItems.map((l) => {
                      const a = l.p.attrs;
                      const isHeavy = l.p.handling.includes("heavy") || l.p.handling.includes("two_person");
                      const warrantyMonths = a.department === "electronics" ? a.warranty?.months ?? 12 : 12;
                      const warrantyYrs = Math.round(warrantyMonths / 12);
                      const requiresInstall = l.p.categoryId === "elec-tv" || l.p.categoryId === "elec-appliances";

                      return (
                        <div
                          key={l.key}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3 first:pt-0"
                        >
                          <div className="flex items-start gap-3.5">
                            <ProductArt product={l.p} className="h-16 w-16 rounded-2xl shrink-0" />
                            <div className="space-y-1.5">
                              <span className="text-[10px] font-black uppercase text-[#085A2E] block">
                                {brandName(l.p)} &bull; {l.p.categoryId || "Electronics"}
                              </span>
                              <h3 className="font-extrabold text-sm text-ink">{l.p.name}</h3>

                              {/* Electronics Attribute Pills */}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                {l.p.attrs?.department === "electronics" && l.p.attrs.model && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                    <span>Model: {String(l.p.attrs.model)}</span>
                                  </span>
                                )}

                                <span className="inline-flex items-center gap-1 rounded-full border border-[#DCEDD2] bg-[#F0F8EC] px-2.5 py-0.5 text-[11px] font-bold text-[#085A2E]">
                                  <ShieldCheck className="h-3 w-3 text-[#085A2E]" />
                                  <span>{warrantyYrs}Y Brand Warranty</span>
                                </span>

                                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                  <Wrench className="h-3 w-3 text-[#085A2E]" />
                                  <span>{requiresInstall ? "Certified Installation Included" : "Plug & Play Setup"}</span>
                                </span>

                                {isHeavy && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                    <Truck className="h-3 w-3 text-muted" />
                                    <span>2-Person Heavy Crew</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Price on Right */}
                          <div className="text-left sm:text-right shrink-0 text-xs">
                            <p className="font-display text-lg font-extrabold text-[#085A2E] tabular">
                              ₹ {l.price.finalPrice * l.it.qty}
                            </p>
                            <p className="text-muted tabular">
                              Qty: {l.it.qty}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Card 3: Policies & Information Matching Screen 8 */}
              <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary" />
                    <h2 className="text-sm font-extrabold text-ink sm:text-base">
                      Policies &amp; information
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-bold text-muted hover:text-ink"
                  >
                    Edit &rsaquo;
                  </button>
                </div>

                <div className="grid gap-4 text-xs sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line/60">
                  {isElectronicsOnly ? (
                    <>
                      <div className="pt-2 sm:pt-0 sm:pr-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-[#085A2E]">
                          <ShieldCheck className="h-3.5 w-3.5 text-[#085A2E]" />
                          <span>100% Genuine Brand Sourced</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Official manufacturer warranty with GST invoice on file.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-[#085A2E]">
                          <Wrench className="h-3.5 w-3.5 text-[#085A2E]" />
                          <span>Certified Installation</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Trained technicians handle unboxing, demo and wall mounting.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <RotateCcw className="h-3.5 w-3.5 text-[#085A2E]" />
                          <span>10-Day Technical Replacement</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Doorstep replacement for any manufacturing defect.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:pl-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <Truck className="h-3.5 w-3.5 text-[#085A2E]" />
                          <span>Damage-Free Transit</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Heavy-cushion packaging with unboxing check at delivery.
                        </p>
                      </div>
                    </>
                  ) : isFashionOnly ? (
                    <>
                      <div className="pt-2 sm:pt-0 sm:pr-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Genuine Brand Guarantee</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          100% authentic merchandise sourced direct from brands.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                          <span>Wardrobe Care Packaging</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Garment-grade dust bag &amp; crease-free protective fold.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <RotateCcw className="h-3.5 w-3.5 text-ink" />
                          <span>7-Day Easy Exchange</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Hassle-free doorstep size and colour replacement.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:pl-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Try &amp; Check at Door</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Verify fit, colour and fabric right when delivered.
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="pt-2 sm:pt-0 sm:pr-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Quality guarantee</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Carefully selected Grade A produce.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-sky-600">
                          <Snowflake className="h-3.5 w-3.5 text-sky-600" />
                          <span>Freshness promise</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Cold-chain delivery to keep it fresh.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:px-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <RotateCcw className="h-3.5 w-3.5 text-ink" />
                          <span>Substitution preference</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          We&apos;ll confirm before any substitution.
                        </p>
                      </div>

                      <div className="pt-2 sm:pt-0 sm:pl-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-ink">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Returns &amp; refunds</span>
                        </div>
                        <p className="text-[11px] text-muted leading-relaxed">
                          Items can be refunded if they don&apos;t meet quality standards.
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PAYMENT */}
          {step === 3 && (
            <div className="rounded-3xl border border-line/80 bg-white p-5 shadow-sm sm:p-6 space-y-4">
              <h2 className="text-lg font-extrabold text-ink">How would you like to pay?</h2>

              {errorMessage && (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                  <div className="flex-1">
                    <strong className="block font-bold">Payment Error</strong>
                    <p className="mt-0.5">{errorMessage}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {pendingOrderCode && (
                        <Link
                          to={`/orders/${pendingOrderCode}`}
                          className="font-bold underline hover:text-red-950"
                        >
                          View order {pendingOrderCode}
                        </Link>
                      )}
                      {isApiDataSource() && state === "failed" && pendingOrderCode && !paymentTimedOut && (
                        <button
                          type="button"
                          className={btn("secondary", "sm")}
                          onClick={async () => {
                            const ret = await retryOnlinePaymentApi(pendingOrderCode);
                            if (ret.ok) {
                              const nextSession: OnlinePaymentSession | null = mockSession
                                ? { ...mockSession, gatewayOrderId: ret.data.gatewayOrderId, keyId: ret.data.keyId ?? mockSession.keyId }
                                : null;
                              if (nextSession) setMockSession(nextSession);
                              setState("pending");
                              setErrorMessage("");
                              if (nextSession?.paymentMode === "razorpay") {
                                await openRazorpayPopup(nextSession);
                              } else {
                                toast("Payment attempt reset. Ready to pay.");
                              }
                            } else {
                              toast(ret.error.message);
                            }
                          }}
                        >
                          Retry Payment
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {state === "pending" && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
                  <Clock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <div>
                    <strong className="block font-bold">Payment is pending confirmation</strong>
                    <p className="mt-0.5">
                      Your bank is processing the transaction. We are listening for confirmation automatically...
                    </p>
                    {pendingOrderCode && (
                      <Link
                        to={`/orders/${pendingOrderCode}`}
                        className="mt-1.5 inline-block font-bold underline hover:text-amber-950"
                      >
                        View order {pendingOrderCode}
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {paymentMethods.map((m) => {
                const blocked = m.id === "cod" && codReason;
                return (
                  <label
                    key={m.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3.5 rounded-2xl p-4 sm:p-5 ring-1 transition min-h-[56px]",
                      pay === m.id ? "bg-primary-tint ring-2 ring-primary" : "ring-line hover:bg-neutral-50/50",
                      blocked && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="radio"
                      name="pay"
                      disabled={!!blocked}
                      checked={pay === m.id}
                      onChange={() => {
                        setPay(m.id);
                        setErrorMessage("");
                      }}
                      className="mt-1 h-4 w-4 accent-primary"
                    />
                    <span className="flex-1">
                      <span className="block font-bold text-ink">{m.label}</span>
                      <span className="block text-xs text-muted mt-0.5">
                        {blocked ? codReason : m.description}
                      </span>
                      {m.id === "upi" && pay === "upi" && (
                        <div className="mt-3.5 space-y-3">
                          <span className="block text-xs font-bold text-ink">Choose UPI App:</span>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {(isApiDataSource()
                              ? [
                                  { name: "Google Pay", handle: "gpay" },
                                  { name: "PhonePe", handle: "phonepe" },
                                  { name: "Paytm", handle: "paytm" },
                                  { name: "BHIM UPI", handle: "bhim" },
                                ]
                              : [
                                  { name: "Google Pay", handle: "user@okhdfcbank" },
                                  { name: "PhonePe", handle: "user@ybl" },
                                  { name: "Paytm", handle: "user@paytm" },
                                  { name: "BHIM UPI", handle: "user@upi" },
                                ]
                            ).map((app) => (
                              <button
                                key={app.name}
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  setUpi(app.handle);
                                  setErrorMessage("");
                                }}
                                className={cn(
                                  "flex min-h-[44px] items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer",
                                  upi === app.handle
                                    ? "border-primary bg-primary text-white shadow-xs font-black"
                                    : "border-line bg-white text-ink hover:bg-neutral-50"
                                )}
                              >
                                {app.name}
                              </button>
                            ))}
                          </div>
                          <div className="max-w-sm pt-1">
                            <span className="block text-[11px] text-muted mb-1">
                              {isApiDataSource() ? "Or enter UPI ID (optional):" : "Or enter UPI ID:"}
                            </span>
                            <input
                              className={inputCls}
                              placeholder={isApiDataSource() ? "yourname@bank" : "yourname@bank (e.g. user@upi)"}
                              value={upi}
                              onChange={(e) => {
                                setUpi(e.target.value.trim());
                                setErrorMessage("");
                              }}
                            />
                            {!isApiDataSource() && (
                              <span className="mt-1 block text-[11px] text-muted">
                                Demo handles: <code className="text-primary font-bold">user@upi</code> (success), <code className="text-red-600 font-bold">fail@upi</code> (bank decline)
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </span>
                  </label>
                );
              })}
              <div className="flex gap-3 pt-2">
                <button
                  className="rounded-2xl border border-line px-5 py-3 text-xs font-bold text-ink"
                  onClick={() => setStep(2)}
                >
                  Back to review
                </button>
                <button
                  className="flex-1 rounded-2xl bg-primary hover:bg-primary-dark py-3 text-xs font-bold text-white shadow transition disabled:opacity-50"
                  disabled={!payOk || state === "processing" || state === "pending" || !!pendingOrderCode}
                  onClick={place}
                >
                  {state === "processing" ? "Verifying payment with bank..." : `Pay ₹ ${charges.total.toLocaleString("en-IN")}`}
                </button>
              </div>
              {(import.meta.env.DEV || import.meta.env.VITE_DEV_PAYMENT_SIM === "true") && isApiDataSource() && mockSession?.paymentMode === "mock" && (
                <div className="mt-3 flex flex-wrap gap-2 rounded-2xl border border-line bg-bg p-3">
                  <button
                    type="button"
                    className={btn("primary", "sm")}
                    onClick={async () => {
                      const sim = await simulateMockPaymentApi(mockSession.orderCode, "success");
                      if (sim.ok) {
                        setState("idle");
                        clear();
                        toast("Order placed successfully!", `/orders/${mockSession.orderCode}`, "View order");
                        navigate(`/checkout/confirmation/${mockSession.orderCode}`);
                      } else {
                        setState("failed");
                        setErrorMessage(sim.error.message);
                        toast(sim.error.message);
                      }
                    }}
                  >
                    Simulate Payment Success
                  </button>
                  <button
                    type="button"
                    className={btn("secondary", "sm")}
                    onClick={async () => {
                      const sim = await simulateMockPaymentApi(mockSession.orderCode, "failure");
                      setState("failed");
                      setErrorMessage(sim.ok ? "Simulated payment failure. You can retry within 15 minutes." : sim.error.message);
                    }}
                  >
                    Simulate Payment Failure
                  </button>
                  {state === "failed" && (
                    <button
                      type="button"
                      className={btn("secondary", "sm")}
                      onClick={async () => {
                        const ret = await retryOnlinePaymentApi(mockSession.orderCode);
                        if (ret.ok) {
                          setMockSession({ ...mockSession, gatewayOrderId: ret.data.gatewayOrderId });
                          setState("pending");
                          setErrorMessage("");
                          toast("Payment attempt reset. Ready to pay.");
                        } else {
                          toast(ret.error.message);
                        }
                      }}
                    >
                      Retry Payment
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Screen 8 Right Column: Order Summary ── */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="rounded-3xl border border-line/80 bg-white p-6 shadow-sm space-y-4">
            <div>
              <h2 className="text-lg font-extrabold text-ink">Order summary</h2>
              <p className="text-xs text-muted">
                {v.valid.length} item{v.valid.length > 1 ? "s" : ""} · One checkout for everything
              </p>
            </div>

            <dl className="space-y-3 text-xs">
              <div className="flex justify-between">
                <div>
                  <dt className="font-semibold text-ink">Product total</dt>
                </div>
                <dd className="tabular font-extrabold text-ink">₹ {charges.itemsTotal.toLocaleString("en-IN")}</dd>
              </div>

              <div className="flex justify-between">
                <div>
                  <dt className="font-semibold text-ink">Delivery charge</dt>
                  <span className="text-[11px] text-muted block">
                    {charges.delivery === 0 ? "Free delivery unlocked" : "Standard slot delivery"}
                  </span>
                </div>
                <dd className="tabular font-extrabold text-ink">
                  {charges.delivery === 0 ? (
                    <span className="text-emerald-700 font-bold">FREE</span>
                  ) : (
                    `₹ ${charges.delivery}`
                  )}
                </dd>
              </div>

              {charges.coldChain > 0 && (
                <div className="flex justify-between">
                  <div>
                    <dt className="font-semibold text-ink">Cold-chain handling charge</dt>
                    <span className="text-[11px] text-muted block">
                      Temperature-controlled insulated delivery (0°C–4°C)
                    </span>
                  </div>
                  <dd className="tabular font-extrabold text-ink">₹ {charges.coldChain}</dd>
                </div>
              )}

              {charges.heavy > 0 && (
                <div className="flex justify-between">
                  <div>
                    <dt className="font-semibold text-ink">Heavy-item handling charge</dt>
                    <span className="text-[11px] text-muted block">
                      Two-person handling for large appliances
                    </span>
                  </div>
                  <dd className="tabular font-extrabold text-ink">₹ {charges.heavy}</dd>
                </div>
              )}

              {charges.discount > 0 && (
                <div className="flex justify-between text-emerald-800">
                  <div>
                    <dt className="font-semibold">MRP Discount</dt>
                    <span className="text-[11px] text-emerald-700 block">Everyday savings applied</span>
                  </div>
                  <dd className="tabular font-extrabold">- ₹ {charges.discount.toLocaleString("en-IN")}</dd>
                </div>
              )}

              {charges.memberSaving > 0 && (
                <div className="flex justify-between text-emerald-800">
                  <div>
                    <dt className="font-semibold">Member savings</dt>
                    <span className="text-[11px] text-emerald-700 block">Rewards member pricing</span>
                  </div>
                  <dd className="tabular font-extrabold">- ₹ {charges.memberSaving.toLocaleString("en-IN")}</dd>
                </div>
              )}

              {charges.taxInclusive > 0 && (
                <div className="flex justify-between text-muted">
                  <div>
                    <dt className="font-semibold text-ink">Taxes (inclusive)</dt>
                    <span className="text-[11px] text-muted block">Included in product prices</span>
                  </div>
                  <dd className="tabular font-extrabold text-ink">₹ {charges.taxInclusive.toLocaleString("en-IN")}</dd>
                </div>
              )}

              <div className="flex justify-between border-t border-line/60 pt-3 text-sm font-extrabold text-ink">
                <dt>Total amount</dt>
                <dd className="tabular text-xl font-display text-ink">
                  ₹ {charges.total.toLocaleString("en-IN")}
                </dd>
              </div>
            </dl>

            {/* Note matching Screen 8 */}
            <div className="rounded-2xl bg-bg/50 p-3 text-[11px] text-muted flex items-start gap-2">
              <Truck className="h-4 w-4 shrink-0 text-muted mt-0.5" />
              <span>
                You&apos;ll receive an order confirmation after payment, with live tracking updates.
              </span>
            </div>

            {/* Bottom Button */}
            {step === 2 ? (
              <button
                type="button"
                onClick={() => {
                  setReviewConfirmed(true);
                  setStep(3);
                }}
                className="w-full rounded-2xl bg-ink hover:bg-black text-white font-extrabold py-3.5 text-xs shadow-md transition flex items-center justify-center gap-1.5"
              >
                <span>Continue to payment</span>
                <span className="text-sm">&rarr;</span>
              </button>
            ) : step === 3 ? (
              <button
                type="button"
                disabled={!payOk || state === "processing"}
                onClick={place}
                className="w-full rounded-2xl bg-primary hover:bg-primary-dark text-white font-extrabold py-3.5 text-xs shadow-md transition disabled:opacity-50"
              >
                {state === "processing" ? "Verifying payment..." : `Pay ₹ ${charges.total.toLocaleString("en-IN")}`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep(step + 1)}
                className="w-full rounded-2xl bg-[#17201B] hover:bg-black text-white font-extrabold py-3.5 text-xs shadow-md transition"
              >
                Continue
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* ── Mobile Sticky Bottom Action Bar (< lg) ── */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-white/95 p-4 pb-safe shadow-[0_-4px_16px_rgba(0,0,0,0.06)] lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="block text-[11px] text-muted">Total amount</span>
            <span className="text-base font-extrabold text-ink tabular">
              ₹ {charges.total.toLocaleString("en-IN")}
            </span>
          </div>
          {step === 0 ? (
            <button
              onClick={saveAddress}
              className="flex-1 min-h-[44px] rounded-2xl bg-[#17201B] py-3 px-5 text-xs font-bold text-white shadow transition hover:bg-black cursor-pointer text-center"
            >
              Continue to delivery
            </button>
          ) : step === 1 ? (
            <button
              onClick={() => setStep(2)}
              className="flex-1 min-h-[44px] rounded-2xl bg-[#17201B] py-3 px-5 text-xs font-bold text-white shadow transition hover:bg-black cursor-pointer text-center"
            >
              Continue to review
            </button>
          ) : step === 2 ? (
            <button
              onClick={() => {
                setReviewConfirmed(true);
                setStep(3);
              }}
              className="flex-1 min-h-[44px] rounded-2xl bg-ink py-3 px-5 text-xs font-bold text-white shadow transition hover:bg-black cursor-pointer text-center"
            >
              Continue to payment &rarr;
            </button>
          ) : (
            <button
              disabled={!payOk || state === "processing"}
              onClick={place}
              className="flex-1 min-h-[44px] rounded-2xl bg-primary py-3 px-5 text-xs font-bold text-white shadow transition hover:bg-primary-dark cursor-pointer text-center disabled:opacity-50"
            >
              {state === "processing" ? "Verifying..." : `Pay ₹ ${charges.total.toLocaleString("en-IN")}`}
            </button>
          )}
        </div>
      </div>
      <AddressDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        form={form}
        setForm={setForm}
        errors={err}
        cartCityId={v.cityId}
        cartCityName={v.city.name}
        onSave={saveNewAddress}
      />
    </TaskPage>
  );
}
