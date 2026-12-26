import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  Wrench,
  RefreshCw,
  Repeat,
  Truck,
  ShieldCheck,
  CheckCircle2,
  Tv,
  Refrigerator,
  Laptop,
  Smartphone,
  Headphones,
  Calendar,
  Clock,
  MapPin,
  Check,
  ChevronRight,
  ArrowRight,
  AlertTriangle,
  Info,
  DollarSign,
  Search,
  Sparkles,
  PhoneCall,
  FileText,
  Sliders,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { requestTechnicianVisitApi } from "@/lib/api/serviceRequests";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { useShopper } from "@/lib/hooks";
import { fetchExchangeRateCardsApi, type ExchangeRateCardItem } from "@/lib/api/exchange";
import { PhoneExchangeWizard } from "@/components/pdp/PhoneExchangeWizard";

interface ElectronicsServicesViewProps {
  initialTab?: "exchange" | "repair" | "installation" | "refurbished";
}

export function ElectronicsServicesView({
  initialTab = "exchange",
}: ElectronicsServicesViewProps) {
  const { city, warehouseId, area } = useShopper();
  const [activeTab, setActiveTab] = useState<"exchange" | "repair" | "installation" | "refurbished">(
    initialTab
  );

  // Exchange Valuation State
  const [exchangeCategory, setExchangeCategory] = useState<"mobile" | "laptop" | "tv" | "appliance">("mobile");
  const [exchangeBrand, setExchangeBrand] = useState("Samsung");
  const [devicePowersOn, setDevicePowersOn] = useState(true);
  const [screenIntact, setScreenIntact] = useState(true);
  const [bodyCondition, setBodyCondition] = useState<"flawless" | "minor_scratches" | "dents">("minor_scratches");
  const [hasAccessories, setHasAccessories] = useState(true);

  // Repair Booking State
  const [repairCategory, setRepairCategory] = useState("Television");
  const [repairBrand, setRepairBrand] = useState("Samsung");
  const [visitBusy, setVisitBusy] = useState(false);
  const [repairIssue, setRepairIssue] = useState("Display / No Picture");
  const [repairPincode, setRepairPincode] = useState(area.pincode || "560001");
  const [repairDate, setRepairDate] = useState("Tomorrow, 10:00 AM – 1:00 PM");
  const [rateCards, setRateCards] = useState<ExchangeRateCardItem[]>([]);

  useEffect(() => {
    let active = true;
    fetchExchangeRateCardsApi().then((res) => {
      if (active && res.ok) setRateCards(res.data.rateCards);
    });
    return () => {
      active = false;
    };
  }, []);

  // Derive dynamic exchange estimate from live rate cards (no hardcoded 18000/11000 fallback)
  const calculateExchangeVal = () => {
    const brandMatches = rateCards.filter(
      (c) => c.brand.toLowerCase() === exchangeBrand.toLowerCase()
    );
    const pool = brandMatches.length > 0 ? brandMatches : rateCards;
    if (pool.length === 0) {
      return { min: 0, max: 0, bonus: 0 };
    }
    const base = Math.round(Math.max(...pool.map((c) => c.baseValuePaise)) / 100);
    const minFloor = Math.round(Math.min(...pool.map((c) => c.minValuePaise)) / 100);

    let multiplier = 1.0;
    if (!devicePowersOn) multiplier *= 0.3;
    if (!screenIntact) multiplier *= 0.55;
    if (bodyCondition === "flawless") multiplier *= 1.15;
    if (bodyCondition === "dents") multiplier *= 0.8;
    if (hasAccessories) multiplier *= 1.08;

    const finalVal = Math.max(minFloor, Math.round((base * multiplier) / 100) * 100);
    return {
      min: Math.max(minFloor, Math.round(finalVal * 0.9)),
      max: Math.round(finalVal * 1.1),
      bonus: Math.round(base * 0.08),
    };
  };

  const exchangeVal = calculateExchangeVal();

  return (
    <TaskPage
      crumbs={[
        { label: "Home", href: "/" },
        { label: "Electronics", href: "/category/electronics" },
        { label: "Services", href: "/services/electronics" },
      ]}
    >
      {/* ── Page Header ── */}
      <div className="mb-8 border-b border-line/60 pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#F0F8EC] text-[#085A2E]">
                <Wrench className="h-4 w-4" />
              </span>
              <span className="text-xs font-black uppercase tracking-wider text-[#085A2E]">
                HyperMart Lifecycle &amp; Device Services
              </span>
            </div>
            <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold text-ink tracking-tight">
              Electronics Services, Repairs &amp; Trade-In
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-muted">
              Certified doorstep support for your home appliances, computing, and handheld electronics in {city.name}.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/category/electronics"
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2 text-xs font-bold text-ink hover:bg-neutral-50 shadow-2xs transition"
            >
              <span>Browse Electronics</span>
              <ChevronRight className="h-3.5 w-3.5 text-muted" />
            </Link>
          </div>
        </div>

        {/* ── Domain Service Tabs ── */}
        <div className="mt-6 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: "exchange" as const, label: "Exchange & Trade-In", icon: Repeat },
            { id: "repair" as const, label: "Doorstep Repair", icon: Wrench },
            { id: "installation" as const, label: "Installation & Demo", icon: Truck },
            { id: "refurbished" as const, label: "Certified Refurbished", icon: RefreshCw },
          ].map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                  active
                    ? "bg-[#085A2E] text-white shadow-sm"
                    : "bg-white border border-line text-muted hover:text-ink hover:border-[#085A2E]/40"
                )}
              >
                <Icon className={cn("h-4 w-4", active ? "text-[#B8F34A]" : "text-[#085A2E]")} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ──────────────── TAB 1: EXCHANGE & TRADE-IN ──────────────── */}
      {activeTab === "exchange" && (
        <div className="space-y-8">
          {/* Main Calculator & Breakdown Grid */}
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            {/* Left: Interactive Valuation Questionnaire (7 cols) */}
            <div className="lg:col-span-7 rounded-3xl border border-[#DCEDD2] bg-white p-5 sm:p-6 shadow-2xs space-y-6">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#085A2E]">
                  Step 1 &bull; Instant Valuation Calculator
                </span>
                <h2 className="text-lg font-extrabold text-ink mt-0.5">
                  Check your old device trade-in value
                </h2>
                <p className="text-xs text-muted">
                  Answer 4 quick checks. The estimated deduction applies instantly to your new HyperMart electronics purchase.
                </p>
              </div>

              <div className="pt-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#085A2E] mb-3">
                  Lock a 7-Day Live Phone Exchange Quote
                </h3>
                <PhoneExchangeWizard />
              </div>

              {/* Category Picker */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-ink">1. Device Category</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: "mobile" as const, label: "Smartphone", icon: Smartphone },
                    { id: "laptop" as const, label: "Laptop", icon: Laptop },
                    { id: "tv" as const, label: "Smart TV", icon: Tv },
                    { id: "appliance" as const, label: "Appliance", icon: Refrigerator },
                  ].map((cat) => {
                    const active = exchangeCategory === cat.id;
                    const Icon = cat.icon;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setExchangeCategory(cat.id)}
                        className={cn(
                          "flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-center transition cursor-pointer",
                          active
                            ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E] font-bold ring-2 ring-[#085A2E]"
                            : "border-line bg-white text-muted hover:border-line hover:text-ink"
                        )}
                      >
                        <Icon className={cn("h-5 w-5", active ? "text-[#085A2E]" : "text-muted")} />
                        <span className="text-xs">{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Brand Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-ink">2. Brand / Manufacturer</label>
                <div className="flex flex-wrap gap-2">
                  {["Samsung", "Apple", "HP", "LG", "Xiaomi", "OnePlus", "Dell", "Other"].map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setExchangeBrand(b)}
                      className={cn(
                        "rounded-xl px-3 py-1.5 text-xs font-bold transition border cursor-pointer",
                        exchangeBrand === b
                          ? "bg-[#085A2E] text-white border-[#085A2E]"
                          : "bg-white text-muted border-line hover:border-neutral-400 hover:text-ink"
                      )}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              {/* Condition Questions */}
              <div className="space-y-3 pt-2 border-t border-line/60">
                <label className="block text-xs font-bold text-ink">3. Physical Condition Assessment</label>
                
                {/* Powers On */}
                <div className="flex items-center justify-between rounded-xl border border-line p-3">
                  <div>
                    <strong className="block text-xs font-bold text-ink">Does the device power on properly?</strong>
                    <span className="text-[11px] text-muted">Screen turns on and OS loads without crashing</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setDevicePowersOn(true)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", devicePowersOn ? "bg-[#085A2E] text-white" : "bg-neutral-100 text-muted")}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setDevicePowersOn(false)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", !devicePowersOn ? "bg-rose-700 text-white" : "bg-neutral-100 text-muted")}
                    >
                      No
                    </button>
                  </div>
                </div>

                {/* Screen Intact */}
                <div className="flex items-center justify-between rounded-xl border border-line p-3">
                  <div>
                    <strong className="block text-xs font-bold text-ink">Is the display / screen crack-free?</strong>
                    <span className="text-[11px] text-muted">No glass cracks, black bleeding, or dead lines</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setScreenIntact(true)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", screenIntact ? "bg-[#085A2E] text-white" : "bg-neutral-100 text-muted")}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setScreenIntact(false)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", !screenIntact ? "bg-rose-700 text-white" : "bg-neutral-100 text-muted")}
                    >
                      No
                    </button>
                  </div>
                </div>

                {/* Body condition */}
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-ink block">Body / Frame condition:</span>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: "flawless" as const, label: "Flawless / Like New" },
                      { id: "minor_scratches" as const, label: "Minor Scratches" },
                      { id: "dents" as const, label: "Heavy Dents" },
                    ].map((cond) => (
                      <button
                        key={cond.id}
                        type="button"
                        onClick={() => setBodyCondition(cond.id)}
                        className={cn(
                          "rounded-xl border p-2 text-center text-xs font-bold transition cursor-pointer",
                          bodyCondition === cond.id
                            ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E]"
                            : "border-line bg-white text-muted hover:border-neutral-400"
                        )}
                      >
                        {cond.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Original Accessories */}
                <div className="flex items-center justify-between rounded-xl border border-line p-3">
                  <div>
                    <strong className="block text-xs font-bold text-ink">Original charger / box included?</strong>
                    <span className="text-[11px] text-muted">Includes working power adapter and charging cable</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setHasAccessories(true)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", hasAccessories ? "bg-[#085A2E] text-white" : "bg-neutral-100 text-muted")}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setHasAccessories(false)}
                      className={cn("px-3 py-1 rounded-lg text-xs font-bold transition", !hasAccessories ? "bg-neutral-700 text-white" : "bg-neutral-100 text-muted")}
                    >
                      No
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Instant Valuation Card & Handover Flow (5 cols) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-3xl border-2 border-[#085A2E] bg-[#F8FAF6] p-6 shadow-sm space-y-4">
                <span className="inline-block rounded-md bg-[#085A2E] text-white px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider">
                  Estimated Trade-in Value
                </span>

                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-3xl sm:text-4xl font-black text-[#085A2E] tabular">
                      {formatINR(exchangeVal.min)} – {formatINR(exchangeVal.max)}
                    </span>
                  </div>
                  <p className="text-xs text-[#14532D] mt-1 font-semibold">
                    Instant deduction applied at checkout for your replacement device.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#DCEDD2] bg-white p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#085A2E] font-bold">
                    <span>HyperMart Exchange Bonus:</span>
                    <span>+ {formatINR(exchangeVal.bonus)}</span>
                  </div>
                  <p className="text-[11px] text-muted leading-relaxed">
                    Extra festive exchange bonus credited when trading in old equipment for energy-efficient 5-Star appliances or 5G devices.
                  </p>
                </div>

                <div className="space-y-2 pt-2 border-t border-line/60">
                  <Link
                    to="/category/electronics?exchange=eligible"
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#085A2E] hover:bg-[#064825] text-white py-3.5 text-xs font-black shadow-md transition active:scale-98"
                  >
                    <span>Browse Exchange-Eligible Electronics</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>

                  <button
                    type="button"
                    onClick={() => toast("This is an estimate only. Pick an exchange-eligible phone and enter your IMEI there to get a verified quote.")}
                    className="w-full rounded-2xl border border-line bg-white hover:bg-neutral-50 text-ink py-2.5 text-xs font-bold transition"
                  >
                    How to get a verified quote
                  </button>
                </div>
              </div>

              {/* Doorstep Handover Trust Strip */}
              <div className="rounded-2xl border border-line bg-white p-4 space-y-2 text-xs">
                <strong className="block text-ink font-bold">How Doorstep Exchange Works:</strong>
                <ul className="space-y-1.5 text-[11px] text-muted">
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#085A2E] shrink-0 mt-0.5" />
                    <span>Technician brings your new product, unboxes it, and inspects the old device.</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#085A2E] shrink-0 mt-0.5" />
                    <span>Free on-site data wipe verification guarantee before handover.</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#085A2E] shrink-0 mt-0.5" />
                    <span>Zero shipping hassle — old unit is packed securely into our transport van.</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── TAB 2: DOORSTEP REPAIR ──────────────── */}
      {activeTab === "repair" && (
        <div className="space-y-8">
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            {/* Left: Repair Booking Form */}
            <div className="lg:col-span-7 rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-2xs space-y-5">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#085A2E]">
                  Doorstep Technician Service
                </span>
                <h2 className="text-lg font-extrabold text-ink mt-0.5">
                  Book an authorized repair visit
                </h2>
                <p className="text-xs text-muted">
                  Certified technicians dispatched to your doorstep with original OEM replacement components.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-ink">Device Category</label>
                  <select
                    value={repairCategory}
                    onChange={(e) => setRepairCategory(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs font-bold text-ink focus:border-[#085A2E] focus:outline-none"
                  >
                    <option value="Television">Televisions (LED / Smart)</option>
                    <option value="Refrigerator">Refrigerators &amp; Coolers</option>
                    <option value="Laptop">Laptops &amp; Computing</option>
                    <option value="Smartphone">Smartphones &amp; Tablets</option>
                    <option value="Washing Machine">Washing Machines</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-ink">Brand</label>
                  <select
                    value={repairBrand}
                    onChange={(e) => setRepairBrand(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs font-bold text-ink focus:border-[#085A2E] focus:outline-none"
                  >
                    <option value="Samsung">Samsung</option>
                    <option value="LG">LG</option>
                    <option value="HP">HP</option>
                    <option value="Apple">Apple</option>
                    <option value="Xiaomi">Xiaomi</option>
                    <option value="Sony">Sony</option>
                    <option value="Other">Other Brand</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-ink">Reported Issue / Fault</label>
                <input
                  type="text"
                  value={repairIssue}
                  onChange={(e) => setRepairIssue(e.target.value)}
                  placeholder="e.g. Display backlight flickers, no cooling, battery drain"
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs font-bold text-ink focus:border-[#085A2E] focus:outline-none"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-ink">Service Pincode</label>
                  <div className="relative mt-1">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#085A2E]" />
                    <input
                      type="text"
                      value={repairPincode}
                      onChange={(e) => setRepairPincode(e.target.value)}
                      className="w-full rounded-xl border border-line bg-bg pl-9 pr-3 py-2 text-xs font-bold text-ink focus:border-[#085A2E] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-ink">Preferred Visit Slot</label>
                  <select
                    value={repairDate}
                    onChange={(e) => setRepairDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs font-bold text-ink focus:border-[#085A2E] focus:outline-none"
                  >
                    <option value="Tomorrow, 10:00 AM – 1:00 PM">Tomorrow, 10:00 AM – 1:00 PM</option>
                    <option value="Tomorrow, 2:00 PM – 5:00 PM">Tomorrow, 2:00 PM – 5:00 PM</option>
                    <option value="Day after, 10:00 AM – 1:00 PM">Day after, 10:00 AM – 1:00 PM</option>
                    <option value="Weekend slot (Saturday 11 AM)">Weekend slot (Saturday 11 AM)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  disabled={visitBusy}
                  onClick={async () => {
                    setVisitBusy(true);
                    const res = await requestTechnicianVisitApi({
                      category: repairCategory,
                      brand: repairBrand,
                      pincode: repairPincode,
                      slot: repairDate,
                    });
                    setVisitBusy(false);
                    toast(
                      res.ok
                        ? "Visit request sent. Our support team will confirm the slot. See it in My complaints."
                        : "We couldn't send your request. Please sign in and try again."
                    );
                  }}
                  className="w-full rounded-2xl bg-[#085A2E] hover:bg-[#064825] text-white py-3.5 text-xs font-black shadow-md transition active:scale-98 cursor-pointer disabled:opacity-60"
                >
                  {visitBusy ? "Sending…" : "Request Doorstep Technician Visit"}
                </button>
              </div>
            </div>

            {/* Right: Service Guarantees (5 cols) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-3xl border border-[#DCEDD2] bg-[#F0F8EC]/60 p-5 space-y-3">
                <h3 className="text-sm font-extrabold text-[#085A2E]">
                  HyperMart Repair Commitments
                </h3>
                <ul className="space-y-2 text-xs text-[#14532D]">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#085A2E] shrink-0 mt-0.5" />
                    <span><strong>100% Genuine Spare Parts:</strong> Procured through official manufacturer channels with brand serial tracking.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#085A2E] shrink-0 mt-0.5" />
                    <span><strong>90-Day Service Warranty:</strong> Replaced parts and labor covered for 90 days following completion.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#085A2E] shrink-0 mt-0.5" />
                    <span><strong>Transparent Diagnostic Pricing:</strong> Free diagnostics when you approve the repair estimate.</span>
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border border-line bg-white p-4 text-xs space-y-1">
                <strong className="block text-ink font-bold">Helpline &amp; Support Desk:</strong>
                <p className="text-[11px] text-muted">
                  Need immediate phone assistance? Call HyperMart Electronics Desk at <span className="font-bold text-[#085A2E]">1800-419-8800</span> (Toll-Free, 8 AM – 9 PM).
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── TAB 3: INSTALLATION & DEMO ──────────────── */}
      {activeTab === "installation" && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-[#DCEDD2] bg-white p-6 shadow-2xs space-y-5">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-[#085A2E]">
                Certified Delivery &amp; Setup
              </span>
              <h2 className="text-xl font-extrabold text-ink mt-0.5">
                Appliance &amp; TV Installation Scheduling
              </h2>
              <p className="text-xs text-muted">
                Free installation by brand-certified engineers for all large appliances and wall-mounted televisions.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-line p-4 bg-neutral-50 space-y-2">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#085A2E] text-white">
                  <Tv className="h-4 w-4" />
                </span>
                <strong className="block text-sm font-extrabold text-ink">Smart TVs</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Includes unboxing, tabletop stand or wall-mount bracket installation, HDMI cable interconnects, and Wi-Fi OTT app setup.
                </p>
              </div>

              <div className="rounded-2xl border border-line p-4 bg-neutral-50 space-y-2">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#085A2E] text-white">
                  <Refrigerator className="h-4 w-4" />
                </span>
                <strong className="block text-sm font-extrabold text-ink">Refrigerators</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Two-person delivery directly to your kitchen, leveling adjustment, stabilizer hookup, and 4-hour settlement guidance.
                </p>
              </div>

              <div className="rounded-2xl border border-line p-4 bg-neutral-50 space-y-2">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#085A2E] text-white">
                  <Laptop className="h-4 w-4" />
                </span>
                <strong className="block text-sm font-extrabold text-ink">Laptops &amp; PCs</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Free Windows 11 activation, Microsoft Office installation, antivirus configuration, and personal data migration.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[#DCEDD2] bg-[#F0F8EC]/50 p-4 space-y-2 text-xs">
              <strong className="block text-[#085A2E] font-bold">Pre-Installation Checklist:</strong>
              <div className="grid gap-2 sm:grid-cols-2 text-[11px] text-[#14532D]">
                <p className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#085A2E]" />
                  <span>Doorways and hallways cleared (minimum 70 cm width for fridges)</span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#085A2E]" />
                  <span>Standard 16A / 5A power outlet within 1.5 metres of mounting point</span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#085A2E]" />
                  <span>Masonry wall inspected for TV bracket weight support</span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#085A2E]" />
                  <span>Wi-Fi SSID and password ready for smart television setup</span>
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── TAB 4: CERTIFIED REFURBISHED ──────────────── */}
      {activeTab === "refurbished" && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-blue-200 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-blue-700">
                  HyperMart Renewed Programme
                </span>
                <h2 className="text-xl font-extrabold text-ink mt-0.5">
                  HyperMart Certified Refurbished Standards
                </h2>
                <p className="text-xs text-muted">
                  Premium flagship smartphones, tablets and laptops inspected, sanitized, and certified like-new.
                </p>
              </div>

              <Link
                to="/category/electronics?c=elec-refurbished"
                className="inline-flex items-center gap-2 rounded-2xl bg-blue-700 hover:bg-blue-800 text-white px-5 py-2.5 text-xs font-bold transition shadow-xs"
              >
                <span>Browse Refurbished Stock</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-line p-4 bg-blue-50/40 space-y-1.5">
                <span className="rounded bg-blue-700 text-white font-black px-2 py-0.5 text-[10px] uppercase">
                  Grade: Excellent
                </span>
                <strong className="block text-sm font-extrabold text-ink">Zero Visible Marks</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Chassis and screen in pristine showroom condition. Battery health certified at 90% or above.
                </p>
              </div>

              <div className="rounded-2xl border border-line p-4 bg-blue-50/40 space-y-1.5">
                <span className="rounded bg-blue-700 text-white font-black px-2 py-0.5 text-[10px] uppercase">
                  Grade: Good
                </span>
                <strong className="block text-sm font-extrabold text-ink">Micro Surface Marks</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Screen completely scratch-free. Minor faint micro-marks on metallic bezel only. Battery health 85%+.
                </p>
              </div>

              <div className="rounded-2xl border border-line p-4 bg-blue-50/40 space-y-1.5">
                <span className="rounded bg-blue-700 text-white font-black px-2 py-0.5 text-[10px] uppercase">
                  45-Point Check
                </span>
                <strong className="block text-sm font-extrabold text-ink">Rigorous Diagnostics</strong>
                <p className="text-[11px] text-muted leading-relaxed">
                  Display touch response, biometric face/fingerprint sensors, cameras, speakers, Wi-Fi and fast-charging verified.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 text-xs space-y-1">
              <strong className="block text-blue-950 font-bold">
                1-Year HyperMart Renewed Warranty &bull; 7-Day Doorstep Replacement
              </strong>
              <p className="text-[11px] text-blue-900 leading-relaxed">
                Every certified renewed device comes packed with a verified warranty card, tested fast-charger, and SIM ejection tool in eco-friendly packaging.
              </p>
            </div>
          </div>
        </div>
      )}
    </TaskPage>
  );
}

