import { useShallow } from "zustand/react/shallow";
import { Link } from "react-router";
import { useEffect, useState } from "react";
import { User, Package, Crown, Repeat, MapPin, Ruler, Sparkles, Smartphone, LogOut, ArrowRight, ShieldCheck, Bell, Check, Heart } from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, Field, inputCls, toast, Pill } from "@/components/ui/primitives";
import { demoCustomers, membershipPlans } from "@/mocks";
import { useAuth, useMember, useWish } from "@/store";
import { useAllOrders } from "@/lib/orders";
import { formatINR, formatDay } from "@/lib/format";
import { cn } from "@/lib/cn";

import { logoutAllCustomerDevices, logoutCustomer, sendCustomerOtp, updateCustomerProfileApi, verifyCustomerOtp } from "@/lib/api/auth";
import { useMeProfileStore } from "@/lib/api/batch4";
import { isApiDataSource } from "@/lib/api/http";
import { useCustomerAccountApi } from "@/lib/api/customer";
import { createSupportCaseApi } from "@/lib/api/customerOrders";
import { getLatestOpenSessionApi } from "@/lib/api/checkoutV2";
import {
  markAllCustomerNotificationsReadApi,
  useCustomerNotificationsApi,
} from "@/lib/api/notifications";

function SignIn() {
  const signIn = useAuth((s) => s.signIn); const setMember = useMember((s) => s.setMember);
  const [phone, setPhone] = useState(""); const [step, setStep] = useState<"phone" | "otp">("phone"); const [otp, setOtp] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const digits = phone.replace(/\D/g, "").slice(-10);
  const send = async () => {
    if (!/^[6-9]\d{9}$/.test(digits)) return setErr("Enter a valid 10-digit mobile number.");
    setErr("");
    if (!isApiDataSource()) {
      setStep("otp");
      toast("OTP sent (demo: 123456)");
      return;
    }
    setBusy(true);
    const res = await sendCustomerOtp(digits);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error.message);
      return;
    }
    setStep("otp");
    toast(`OTP sent to +91 •••••${digits.slice(-4)}`);
  };
  const verify = async () => {
    if (!isApiDataSource()) {
      if (otp !== "123456") return setErr("That code isn't right. Demo code is 123456.");
      const c = demoCustomers.find((x) => x.phone.replace(/\D/g, "").endsWith(digits)) ?? demoCustomers[0];
      signIn(c.id); setMember(c.isMember); toast(`Welcome, ${c.name.split(" ")[0]}`);
      return;
    }
    if (otp.length !== 6) return setErr("Enter the 6-digit code sent to your mobile.");
    setErr("");
    setBusy(true);
    const res = await verifyCustomerOtp(digits, otp);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error.message);
      return;
    }
    signIn(res.data.customerCode, res.data);
    setMember(res.data.isMember);
    toast(`Welcome, ${res.data.name.split(" ")[0]}`);
  };
  return (
    <TaskPage wide={false} crumbs={[{ label: "Home", href: "/" }, { label: "Sign in" }]}>
      <div className="grid overflow-hidden rounded-4xl bg-white shadow-pop md:grid-cols-2">
        <div className="relative hidden flex-col justify-between overflow-hidden bg-primary p-8 text-white md:flex">
          <div className="absolute -bottom-16 -right-16 h-56 w-56 rounded-full bg-accent/20" />
          <div><p className="text-xs font-bold uppercase tracking-widest text-accent">HyperMart account</p><h1 className="mt-3 text-3xl font-extrabold leading-tight">Track orders, save addresses and get <span className="text-accent">member prices.</span></h1></div>
          <ul className="space-y-2 text-sm text-white/80">{["Orders and returns in one place", "Faster checkout", "Restock alerts on WhatsApp"].map((x) => <li key={x} className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-accent" />{x}</li>)}</ul>
        </div>
        <div className="p-6 sm:p-8">
          <h2 className="text-2xl font-extrabold">{step === "phone" ? "Sign in or sign up" : "Enter the code"}</h2>
          <p className="mb-5 text-sm text-muted">{step === "phone" ? "We’ll send a one-time code to your mobile." : `Sent to +91 ${digits.slice(0, 5)} ${digits.slice(5)}`}</p>
          {step === "phone" ? (
            <Field label="Mobile number" error={err}><div className="flex gap-2"><span className="grid place-items-center rounded-xl bg-bg px-3 text-sm font-semibold">+91</span><input inputMode="numeric" autoComplete="tel" className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="98400 00001" /></div></Field>
          ) : (
            <Field label="6-digit code" error={err}><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={cn(inputCls, "text-center font-display text-2xl tracking-[0.5em]")} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && verify()} /></Field>
          )}
          <button disabled={busy} className={btn("primary", "lg", "mt-4 w-full")} onClick={step === "phone" ? send : verify}>{step === "phone" ? (busy ? "Sending..." : "Send code") : (busy ? "Verifying..." : "Verify and continue")} <ArrowRight className="h-4 w-4" /></button>
          {step === "otp" && <button className="mt-3 text-sm font-semibold text-primary" onClick={() => { setStep("phone"); setOtp(""); setErr(""); }}>Change number</button>}
          {!isApiDataSource() && (
            <div className="mt-6 rounded-2xl bg-primary-soft p-4 text-xs text-muted"><b className="text-ink">Demo accounts:</b> {demoCustomers.map((c) => <button key={c.id} className="mr-2 font-semibold text-primary underline" onClick={() => setPhone(c.phone.replace("+91", "").trim())}>{c.name} ({c.phone})</button>)}<br />OTP is always 123456.</div>
          )}
        </div>
      </div>
    </TaskPage>
  );
}

export default function Account() {
  const { customerId, customer: authCustomer, signOut } = useAuth(useShallow((s) => ({ customerId: s.customerId, customer: s.customer, signOut: s.signOut })));
  const setAuthCustomer = useAuth((s) => s.setCustomer);
  const [editProfile, setEditProfile] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const { isMember, setMember } = useMember(useShallow((s) => ({ isMember: s.isMember, setMember: s.setMember })));
  const wishCount = useWish((s) => s.ids.length);
  const orders = useAllOrders();
  const [openCheckoutSession, setOpenCheckoutSession] = useState<{
    sessionCode: string;
    itemCount: number;
    totalPaise: number;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    void getLatestOpenSessionApi().then((res) => {
      if (alive && res.ok && res.data.session) {
        setOpenCheckoutSession(res.data.session);
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  const apiAddresses = useCustomerAccountApi((s) => s.addresses);
  const apiNotifs = useCustomerNotificationsApi((s) => s.items);
  const apiUnread = useCustomerNotificationsApi((s) => s.unreadCount);
  const meProfile = useMeProfileStore((s) => s.profile);
  const fetchMeProfile = useMeProfileStore((s) => s.fetchProfile);
  useEffect(() => {
    if (isApiDataSource() && authCustomer) {
      void fetchMeProfile();
    }
  }, [authCustomer, fetchMeProfile]);
  const demoMatch = demoCustomers.find((x) => x.id === customerId);
  const c = authCustomer
    ? {
        id: authCustomer.customerCode,
        name: authCustomer.name,
        phone: authCustomer.phone ?? "",
        email: authCustomer.email ?? "",
        isMember: authCustomer.isMember,
        memberSince: authCustomer.memberSince ?? undefined,
        addresses: isApiDataSource() ? apiAddresses : (demoMatch?.addresses ?? []),
        fitProfile: demoMatch?.fitProfile,
        beautyProfile: demoMatch?.beautyProfile,
        savedDevices: demoMatch?.savedDevices ?? [],
        consents: demoMatch?.consents ?? { orderUpdates: true, offers: false, restock: false, whatsapp: false },
      }
    : demoMatch;
  if (!c) return <SignIn />;
  const mine = orders.filter((o) => o.customerId === c.id || !o.customerId || o.customerId === "guest");
  const active = mine.filter((o) => !["delivered", "cancelled"].includes(o.status)).length;
  const plan = membershipPlans[0];
  const strengthPct = meProfile?.strengthPct ?? 0;
  const tiles = [
    { href: "/account/me", icon: User, title: "My \"Me\" profile", text: `Profile strength ${strengthPct}% · fit, beauty & device preferences` },
    { href: "/orders", icon: Package, title: "My orders", text: `${mine.length} orders · ${active} active` },
    { href: "/account/wishlist", icon: Heart, title: "My Wishlist", text: wishCount > 0 ? `${wishCount} saved ${wishCount === 1 ? "item" : "items"}` : "Save items for later" },
    { href: "/account/subscriptions", icon: Repeat, title: "Subscriptions", text: "Milk, eggs and staples on repeat" },
    { href: "/account/addresses", icon: MapPin, title: "Saved addresses", text: `${c.addresses.length} saved · ${c.addresses.map((a) => a.label).join(", ")}` },
    { href: "/account/fit-profile", icon: Ruler, title: "Fit profile", text: c.fitProfile ? `${c.fitProfile.heightCm} cm · top ${c.fitProfile.usualTopSize} · waist ${c.fitProfile.usualWaist}` : "Add your sizes for better fit advice" },
    { href: "/account/beauty-routine", icon: Sparkles, title: "Beauty profile", text: c.beautyProfile ? `${c.beautyProfile.skinType} skin · ${c.beautyProfile.preferredShades.length} saved shades` : "Save your skin type and shades" },
    { href: "/account/devices", icon: Smartphone, title: "My devices", text: c.savedDevices?.length ? c.savedDevices.map((d) => d.model).join(", ") : "Save devices for compatibility checks" },
  ];
  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "My account" }]}>
      <div className="relative mb-6 flex flex-wrap items-center gap-5 overflow-hidden rounded-4xl bg-primary p-6 text-white shadow-pop sm:p-8">
        <div className="absolute -right-12 -top-12 h-52 w-52 rounded-full bg-accent/15" />
        <span className="grid h-16 w-16 place-items-center rounded-full bg-accent font-display text-2xl font-extrabold text-accent-text">{c.name.split(" ").map((n) => n[0]).join("")}</span>
        <div className="flex-1"><h1 className="text-2xl font-extrabold sm:text-3xl">Hi, {c.name.split(" ")[0]}</h1><p className="text-sm text-white/75">{[c.phone, c.email].filter(Boolean).join(" · ")}</p></div>
        <Link
          to="/account/me"
          className="relative flex items-center gap-2.5 rounded-2xl bg-white/10 px-3.5 py-2 text-xs font-bold text-white ring-1 ring-white/20 transition hover:bg-white/20"
        >
          <span
            className="grid h-8 w-8 place-items-center rounded-full text-[11px] font-extrabold text-white"
            style={{
              background: `conic-gradient(#A6E22E ${strengthPct * 3.6}deg, rgba(255,255,255,0.2) 0deg)`,
            }}
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-primary">{strengthPct}%</span>
          </span>
          <span>Profile strength</span>
        </Link>
        {isMember && <Pill tone="lime" icon={<Crown className="h-3.5 w-3.5" />}>Rewards member</Pill>}
        <div className="flex flex-wrap gap-2">
          <button onClick={async () => { if (isApiDataSource()) await logoutCustomer(); signOut(); toast("Signed out"); }} className={btn("white", "sm", "relative")}><LogOut className="h-4 w-4" />Sign out</button>
          {isApiDataSource() && (
            <button onClick={async () => { await logoutAllCustomerDevices(); signOut(); toast("Signed out from all devices"); }} className={btn("white", "sm", "relative")}>Sign out all devices</button>
          )}
          <button
            type="button"
            onClick={async () => {
              if (!window.confirm("Submit an account deletion request to Support? We will verify and process your request.")) return;
              const res = await createSupportCaseApi({
                category: "other",
                message: "Account deletion request submitted from customer account page.",
              });
              if (res.ok) {
                toast(`Deletion request ${res.data.caseCode} submitted to Support.`);
              } else {
                toast(res.error.message);
              }
            }}
            className={btn("white", "sm", "relative text-rose-700")}
          >
            Delete my account
          </button>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-8">
          {openCheckoutSession && (
            <Link
              to={`/checkout/${openCheckoutSession.sessionCode}`}
              className="sm:col-span-2 flex items-center justify-between gap-4 rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-card transition hover:bg-emerald-100/70"
            >
              <div>
                <span className="block text-xs font-bold uppercase tracking-wide text-emerald-800">
                  Complete your order
                </span>
                <span className="block font-bold text-ink">
                  {openCheckoutSession.itemCount} item(s) waiting · ₹
                  {Math.round(openCheckoutSession.totalPaise / 100)}
                </span>
              </div>
              <span className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white">
                Resume
              </span>
            </Link>
          )}
          {tiles.map(({ href, icon: I, title, text }) => (
            <Link key={href} to={href} className="group flex items-start gap-4 rounded-3xl bg-white p-5 shadow-card ring-1 ring-line/60 transition hover:-translate-y-0.5 hover:shadow-lift">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary-tint text-primary transition group-hover:bg-accent group-hover:text-accent-text"><I className="h-5 w-5" /></span>
              <span className="min-w-0"><span className="block font-bold">{title}</span><span className="block text-sm text-muted">{text}</span></span>
            </Link>))}
        </div>
        <aside className="space-y-4 lg:col-span-4">
          {isApiDataSource() && (
            <div className="rounded-3xl bg-white p-5 shadow-card ring-1 ring-line/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-extrabold text-sm flex items-center gap-2">
                  <User className="h-4 w-4 text-primary" />
                  Profile details
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setProfileName(c.name);
                    setProfileEmail(c.email ?? "");
                    setProfilePhone("");
                    setEditProfile((v) => !v);
                  }}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  {editProfile ? "Cancel" : "Edit"}
                </button>
              </div>
              {!editProfile ? (
                <div className="space-y-1 text-xs text-muted">
                  <p><strong className="text-ink">Name:</strong> {c.name}</p>
                  <p><strong className="text-ink">Phone:</strong> {c.phone || "Not added"}</p>
                  <p><strong className="text-ink">Email:</strong> {c.email || "Not added"}</p>
                </div>
              ) : (
                <form
                  className="space-y-3"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (profileName.trim().length < 2) {
                      toast("Enter your full name (at least 2 characters)");
                      return;
                    }
                    setProfileBusy(true);
                    const res = await updateCustomerProfileApi({
                      fullName: profileName.trim(),
                      email: profileEmail.trim() || null,
                      phone: profilePhone.trim() || null,
                      acceptTerms: true,
                    });
                    setProfileBusy(false);
                    if (res.ok) {
                      setAuthCustomer(res.data);
                      setEditProfile(false);
                      toast("Profile updated");
                    } else {
                      toast(res.error.message);
                    }
                  }}
                >
                  <Field label="Full name">
                    <input
                      className={inputCls}
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      required
                      minLength={2}
                    />
                  </Field>
                  <Field label="Email (optional)">
                    <input
                      type="email"
                      className={inputCls}
                      value={profileEmail}
                      onChange={(e) => setProfileEmail(e.target.value)}
                      placeholder="you@example.com"
                    />
                  </Field>
                  {!c.phone && (
                    <Field label="Mobile number (optional)">
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        className={inputCls}
                        value={profilePhone}
                        onChange={(e) => setProfilePhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        placeholder="98400 00001"
                      />
                    </Field>
                  )}
                  <button type="submit" disabled={profileBusy} className={btn("primary", "sm", "w-full")}>
                    {profileBusy ? "Saving..." : "Save profile"}
                  </button>
                </form>
              )}
            </div>
          )}
          <div className="rounded-3xl bg-accent-tint p-5 ring-1 ring-accent">
            <div className="flex items-center gap-2"><Crown className="h-5 w-5 text-primary" /><h2 className="font-extrabold">HyperMart Rewards</h2></div>
            <p className="mt-1 text-sm text-muted">{isMember ? `Member${c.memberSince ? ` since ${formatDay(c.memberSince)}` : ""}` : `${formatINR(plan.priceYearly)} a year or ${formatINR(plan.priceMonthly)} a month · ${plan.trialDays}-day free trial`}</p>
            <ul className="my-3 space-y-1.5 text-sm">{plan.benefits.map((b) => <li key={b} className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-primary shrink-0" /><span>{b}</span></li>)}</ul>
            <button className={btn(isMember ? "secondary" : "primary", "md", "w-full")} onClick={() => { setMember(!isMember); toast(isMember ? "Membership turned off (demo)" : "Welcome to Rewards!"); }}>{isMember ? "Turn off membership (demo)" : "Start free trial"}</button>
          </div>
          <div className="rounded-3xl bg-white p-5 shadow-card">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-extrabold">
                <Bell className="h-4 w-4 text-primary" />
                Notifications
                {isApiDataSource() && apiUnread > 0 && (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-white" data-testid="notif-unread-count">
                    {apiUnread}
                  </span>
                )}
              </h2>
              {isApiDataSource() && apiUnread > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllCustomerNotificationsReadApi()}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  Mark all read
                </button>
              )}
            </div>
            {isApiDataSource() && apiNotifs.length > 0 ? (
              <ul className="space-y-2 text-xs">
                {apiNotifs.slice(0, 5).map((n) => (
                  <li key={n.id} className={cn("rounded-xl p-2", n.read ? "bg-bg text-muted" : "bg-primary-tint font-semibold text-ink")}>
                    {n.message}
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="space-y-1.5 text-sm">{([["Order updates", true], ["Offers", c.consents.offers], ["Restock alerts", c.consents.restock], ["WhatsApp", c.consents.whatsapp]] as const).map(([l, v]) => <li key={l} className="flex justify-between"><span>{l}</span><span className={v ? "font-semibold text-primary" : "text-muted"}>{v ? "On" : "Off"}</span></li>)}</ul>
            )}
          </div>
        </aside>
      </div>
    </TaskPage>
  );
}
