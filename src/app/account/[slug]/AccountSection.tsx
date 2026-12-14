"use client";
import Link from "next/link";
import { Check, Crown, Home, MapPin, Repeat, Ruler, Smartphone, Sparkles, Building2, ArrowRight } from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { ProductCard } from "@/components/product/ProductCard";
import { btn, EmptyState, LinkButton, Pill, toast } from "@/components/ui/primitives";
import { demoCustomers, membershipPlans } from "@/mocks";
import { useAuth, useCart, useMember, useWish } from "@/store";
import { useAllOrders } from "@/lib/orders";
import { allProducts, getProductById } from "@/lib/catalog";
import { formatDay, formatINR } from "@/lib/format";
import { ACCOUNT_SECTIONS, type AccountSlug } from "./sections";

const FREQUENCY: Record<string, string> = { daily: "Every day", alternate_days: "Every other day", weekly: "Every week" };

/** Picks catalogue items with a real photo, so suggestion grids never show blanks. */
const withPhoto = <T extends { images: { src: string }[] }>(items: T[]) => items.filter((p) => p.images?.[0]?.src);

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-3xl bg-white p-5 shadow-card ring-1 ring-line/60">{children}</div>;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line/60 py-2.5 text-sm last:border-0">
      <span className="text-muted">{label}</span>
      <span className="font-semibold text-right">{value}</span>
    </div>
  );
}

export function AccountSection({ slug }: { slug: AccountSlug }) {
  const customerId = useAuth((s) => s.customerId);
  const { isMember, setMember } = useMember();
  const cartItems = useCart((s) => s.items);
  const savedItems = useCart((s) => s.saved);
  const wish = useWish((s) => s.ids);
  const orders = useAllOrders();
  const c = demoCustomers.find((x) => x.id === customerId);
  const title = ACCOUNT_SECTIONS[slug];
  const crumbs = [{ label: "Home", href: "/shop" }, { label: "My account", href: "/account" }, { label: title }];

  if (!c) {
    return (
      <TaskPage wide={false} crumbs={crumbs}>
        <EmptyState icon={<Crown className="h-7 w-7" />} title={`Sign in to see ${title.toLowerCase()}`} action={<LinkButton href="/account">Sign in</LinkButton>}>
          Your account keeps addresses, subscriptions, sizes and rewards in one place.
        </EmptyState>
      </TaskPage>
    );
  }

  const mine = orders.filter((o) => o.customerId === c.id);
  let body: React.ReactNode = null;

  if (slug === "addresses") {
    body = (
      <div className="grid gap-4 sm:grid-cols-2">
        {c.addresses.map((a) => (
          <Card key={a.id}>
            <div className="mb-2 flex items-center gap-2">
              {a.label === "Work" ? <Building2 className="h-4 w-4 text-primary" /> : <Home className="h-4 w-4 text-primary" />}
              <h2 className="font-extrabold">{a.label}</h2>
              {a.id === c.defaultAddressId && <Pill tone="green">Default</Pill>}
            </div>
            <p className="text-sm font-semibold">{a.name} · {a.phone}</p>
            <p className="text-sm text-muted">{[a.line1, a.line2, a.landmark, a.area, `${a.city}, ${a.state} ${a.pincode}`].filter(Boolean).join(", ")}</p>
            {a.access && (
              <p className="mt-2 text-xs text-muted">
                {a.access.buildingType.replace(/_/g, " ")}
                {a.access.floor !== undefined ? ` · floor ${a.access.floor}` : ""}
                {a.access.lift ? " · lift" : ""}
                {a.access.gateNote ? ` · ${a.access.gateNote}` : ""}
              </p>
            )}
          </Card>
        ))}
        <p className="text-sm text-muted sm:col-span-2">New addresses are added at checkout and saved here.</p>
      </div>
    );
  }

  if (slug === "subscriptions") {
    const active = [...cartItems, ...savedItems].filter((i) => i.subscription);
    const subscribable = withPhoto(allProducts().filter((p) => p.department === "food" && (p.attrs as { subscribable?: boolean }).subscribable)).slice(0, 8);
    body = (
      <div className="space-y-6">
        {active.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {active.map((i) => {
              const p = getProductById(i.productId);
              if (!p) return null;
              return (
                <Card key={`${i.productId}-${i.variantKey}`}>
                  <div className="flex items-center gap-3">
                    <Repeat className="h-5 w-5 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <Link href={`/product/${p.slug}`} className="block truncate font-bold hover:text-primary">{p.name}</Link>
                      <p className="text-sm text-muted">{FREQUENCY[i.subscription!.frequency]} · qty {i.qty} · starts {formatDay(i.subscription!.startDate)}</p>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={<Repeat className="h-7 w-7" />} title="No subscriptions yet">
            Choose “Subscribe & repeat” on any daily item below. It starts with your next order.
          </EmptyState>
        )}
        <section>
          <h2 className="mb-3 text-xl font-extrabold">Items you can subscribe to</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{subscribable.map((p) => <ProductCard key={p.id} product={p} />)}</div>
        </section>
      </div>
    );
  }

  if (slug === "rewards") {
    const plan = membershipPlans[0];
    const spent = mine.reduce((s, o) => s + o.charges.total, 0);
    body = (
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <Card>
            <div className="flex items-center gap-2"><Crown className="h-5 w-5 text-primary" /><h2 className="text-xl font-extrabold">{plan.name}</h2></div>
            <p className="mt-1 text-sm text-muted">
              {isMember ? `You're a member${c.memberSince ? ` since ${formatDay(c.memberSince)}` : ""}.` : `${formatINR(plan.priceYearly)} a year or ${formatINR(plan.priceMonthly)} a month · ${plan.trialDays}-day free trial`}
            </p>
            <ul className="my-4 space-y-2 text-sm">{plan.benefits.map((b) => <li key={b} className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />{b}</li>)}</ul>
            <button className={btn(isMember ? "secondary" : "primary", "md", "w-full sm:w-auto")} onClick={() => { setMember(!isMember); toast(isMember ? "Membership turned off (demo)" : "Welcome to Rewards!"); }}>
              {isMember ? "Turn off membership (demo)" : "Start free trial"}
            </button>
          </Card>
        </div>
        <div className="lg:col-span-5">
          <Card>
            <h2 className="mb-2 font-extrabold">Your activity</h2>
            <Row label="Orders placed" value={mine.length} />
            <Row label="Total spent" value={formatINR(spent)} />
            <Row label="Status" value={isMember ? <Pill tone="lime">Member</Pill> : "Not a member"} />
          </Card>
        </div>
      </div>
    );
  }

  if (slug === "fit-profile") {
    const f = c.fitProfile;
    body = f ? (
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5"><Card>
          <div className="mb-2 flex items-center gap-2"><Ruler className="h-5 w-5 text-primary" /><h2 className="font-extrabold">Your sizes</h2></div>
          <Row label="Height" value={`${f.heightCm} cm`} />
          <Row label="Usual top size" value={f.usualTopSize} />
          <Row label="Usual waist" value={`${f.usualWaist} in`} />
          <Row label="Preferred fit" value={String(f.preferredFit ?? "—")} />
        </Card></div>
        <div className="lg:col-span-7"><Card>
          <h2 className="font-extrabold">How we use it</h2>
          <p className="mt-1 text-sm text-muted">Fashion product pages compare each size chart with these numbers and suggest your size.</p>
          <LinkButton href="/category/fashion" className="mt-4">Shop fashion <ArrowRight className="h-4 w-4" /></LinkButton>
        </Card></div>
      </div>
    ) : <EmptyState icon={<Ruler className="h-7 w-7" />} title="No sizes saved" action={<LinkButton href="/category/fashion">Shop fashion</LinkButton>}>Pick a size on any fashion item and we'll remember it.</EmptyState>;
  }

  if (slug === "beauty-routine") {
    const b = c.beautyProfile;
    const saved = withPhoto(wish.map((id) => getProductById(id)).filter((p): p is NonNullable<typeof p> => p?.department === "beauty"));
    body = (
      <div className="space-y-6">
        {b && (
          <Card>
            <div className="mb-2 flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" /><h2 className="font-extrabold">Beauty profile</h2></div>
            <Row label="Skin type" value={b.skinType} />
            <Row label="Hair type" value={b.hairType} />
            <Row label="Saved shades" value={b.preferredShades.join(", ") || "—"} />
          </Card>
        )}
        <section>
          <h2 className="mb-3 text-xl font-extrabold">Products in my routine</h2>
          {saved.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{saved.map((p) => <ProductCard key={p.id} product={p} />)}</div>
          ) : (
            <EmptyState icon={<Sparkles className="h-7 w-7" />} title="Your routine is empty" action={<LinkButton href="/category/beauty">Shop beauty</LinkButton>}>
              Tap the heart on any beauty product to add it to your routine.
            </EmptyState>
          )}
        </section>
      </div>
    );
  }

  if (slug === "devices") {
    const devices = c.savedDevices ?? [];
    body = devices.length ? (
      <div className="grid gap-3 sm:grid-cols-2">
        {devices.map((d) => (
          <Card key={d.model}>
            <div className="flex items-center gap-3">
              <Smartphone className="h-5 w-5 text-primary" />
              <div><p className="font-bold">{d.model}</p><p className="text-sm text-muted">Added {formatDay(d.addedOn)}</p></div>
            </div>
          </Card>
        ))}
        <p className="text-sm text-muted sm:col-span-2">Electronics pages check chargers, cases and accessories against these devices.</p>
      </div>
    ) : <EmptyState icon={<Smartphone className="h-7 w-7" />} title="No devices saved" action={<LinkButton href="/category/electronics">Shop electronics</LinkButton>}>Devices you buy here are saved automatically.</EmptyState>;
  }

  return (
    <TaskPage crumbs={crumbs}>
      <h1 className="mb-5 flex items-center gap-2 text-2xl font-extrabold sm:text-3xl">
        {slug === "addresses" && <MapPin className="h-6 w-6 text-primary" />}
        {title}
      </h1>
      {body}
    </TaskPage>
  );
}
