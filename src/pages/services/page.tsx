import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  ArrowRight,
  Building2,
  ChefHat,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wrench,
} from "lucide-react";
import { getServicesHubSummary } from "@/lib/api/servicesHub";

export default function ServicesHubPage() {
  const [summary, setSummary] = useState<{
    refurbReadyCount: number;
    activeMakersCount: number;
    homemadeProductsCount: number;
    refurbWarrantyMonths: number;
  } | null>(null);

  useEffect(() => {
    void getServicesHubSummary().then((r) => {
      if (r.ok) setSummary(r.data);
    });
  }, []);

  const cards = [
    {
      title: "Refurbished Electronics",
      desc: `12-point QC verified devices with ${summary?.refurbWarrantyMonths ?? 4}-month HyperMart warranty.`,
      badge: `${summary?.refurbReadyCount ?? "—"} ready`,
      to: "/services/refurbished",
      icon: Smartphone,
    },
    {
      title: "Phone Exchange",
      desc: "Instant trade-in quote and doorstep pickup when your new device arrives.",
      badge: "Instant quote",
      to: "/services/exchange",
      icon: RefreshCw,
    },
    {
      title: "Home-made & Regional Food",
      desc: `Small-batch Kongu, Chettinad & Nilgiri specialties from ${summary?.activeMakersCount ?? "—"} verified makers.`,
      badge: `${summary?.homemadeProductsCount ?? "—"} items`,
      to: "/food/home-made",
      icon: ChefHat,
    },
    {
      title: "Appliance Installation",
      desc: "Free brand-authorised installation scheduling with home-fit verification.",
      badge: "Included free",
      to: "/orders",
      icon: Wrench,
    },
    {
      title: "Warranty & Protection",
      desc: "Track active warranties, download invoices, and raise brand service claims.",
      badge: "4+ months",
      to: "/services/warranty",
      icon: ShieldCheck,
    },
    {
      title: "Bulk & Business Orders",
      desc: "GSTIN invoices, formal quotes, and scheduled van delivery for Coimbatore businesses.",
      badge: "B2B quotes",
      to: "/bulk",
      icon: Building2,
    },
    {
      title: "Order on Call",
      desc: "Prefer ordering over a phone call? Our Order Assistants confirm items and OTP live.",
      badge: "08:00–21:00",
      to: "/help",
      icon: PhoneCall,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F7FAF8] px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="rounded-3xl bg-[#073922] p-8 text-white">
          <p className="text-xs font-bold uppercase tracking-widest text-[#A6F4C5]">
            HyperMart Services · Coimbatore
          </p>
          <h1 className="mt-2 text-3xl font-extrabold sm:text-4xl">
            Everything beyond the cart
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-[#D1FAE5]">
            Certified refurbished devices, home-made regional foods from local kitchens, free
            appliance installation tracking, and business quotes — all backed by our Coimbatore hub.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <Link
                key={c.title}
                to={c.to}
                className="group flex flex-col justify-between rounded-2xl border border-[#E1E8E3] bg-white p-6 transition hover:border-[#087A4A] hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#ECFDF3] text-[#073922]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="rounded-full bg-[#F2F4F7] px-3 py-1 text-xs font-bold text-[#073922]">
                      {c.badge}
                    </span>
                  </div>
                  <h2 className="mt-4 text-lg font-extrabold text-[#073922]">{c.title}</h2>
                  <p className="mt-1.5 text-sm text-[#475467]">{c.desc}</p>
                </div>
                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-[#087A4A] group-hover:translate-x-0.5 transition">
                  Explore <ArrowRight className="h-4 w-4" />
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
