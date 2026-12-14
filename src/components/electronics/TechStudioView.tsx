"use client";

import React, { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import * as Icons from "lucide-react";
import {
  Search,
  X,
  ArrowRight,
  ChevronRight,
  SlidersHorizontal,
  Cpu,
  ShieldCheck,
  MapPin,
  SearchX,
  ChevronDown,
  Sliders,
  RefreshCw,
} from "lucide-react";
import type { Category, Product } from "@/types";
import { useNow, useShopper } from "@/lib/hooks";
import {
  productsInCity,
  topCategoryOf,
  topCategories,
  brandName,
  brandsInDepartment,
  getStock,
  getProductById,
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
import { ProductArt } from "@/components/product/ProductArt";
import { FilterSheet, SortSheet } from "@/components/product/FilterSheet";
import { EmptyState, btn } from "@/components/ui/primitives";
import { DomainCategoryExplorer } from "@/components/shared/DomainCategoryExplorer";
import { DomainActiveFilterPills } from "@/components/shared/DomainActiveFilterPills";
import { ElectronicsProductCard } from "./ElectronicsProductCard";
import { SuitabilityModal } from "@/components/pdp/modals/SuitabilityModal";
import { CompatibilityModal } from "@/components/pdp/modals/CompatibilityModal";
import { HomeFitModal } from "@/components/pdp/modals/HomeFitModal";
import { WarrantyModal } from "@/components/pdp/modals/WarrantyModal";
import { RepairAndExchangeModal } from "@/components/pdp/modals/RepairAndExchangeModal";
import { DeviceExchangePrepModal } from "@/components/pdp/modals/DeviceExchangePrepModal";
import { CompareDevicesModal } from "@/components/pdp/modals/CompareDevicesModal";
import { cn } from "@/lib/cn";

type Opt = { value: string; label: string };
type FilterDef = {
  key: string;
  label: string;
  options: (ps: Product[]) => Opt[];
  test: (p: Product, v: string, ctx: { warehouseId: string; price: number }) => boolean;
};

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort().map((v) => ({ value: v, label: v }));

const ELEC_FILTERS: FilterDef[] = [
  {
    key: "brand",
    label: "Brand",
    options: (ps) => uniq(ps.map(brandName)),
    test: (p, v) => brandName(p) === v,
  },
  {
    key: "price",
    label: "Price",
    options: () => [
      { value: "lt2", label: "Under ₹2,000" },
      { value: "2to20", label: "₹2,000–₹20,000" },
      { value: "gt20", label: "Above ₹20,000" },
    ],
    test: (_p, v, c) => (v === "lt2" ? c.price < 2000 : v === "2to20" ? c.price >= 2000 && c.price <= 20000 : c.price > 20000),
  },
  {
    key: "screen",
    label: "Screen / Size",
    options: (ps) =>
      uniq(
        ps.flatMap((p) =>
          p.attrs.department === "electronics"
            ? p.attrs.specs
                .filter((s) => s.label.toLowerCase().includes("screen") || s.label.toLowerCase().includes("display"))
                .map((s) => s.value)
            : []
        )
      ),
    test: (p, v) =>
      p.attrs.department === "electronics" &&
      p.attrs.specs.some(
        (s) => (s.label.toLowerCase().includes("screen") || s.label.toLowerCase().includes("display")) && s.value === v
      ),
  },
  {
    key: "ram",
    label: "RAM / Memory",
    options: (ps) =>
      uniq(
        ps.flatMap((p) =>
          p.attrs.department === "electronics"
            ? p.attrs.specs
                .filter((s) => s.label.toLowerCase().includes("ram") || s.label.toLowerCase().includes("memory"))
                .map((s) => s.value)
            : []
        )
      ),
    test: (p, v) =>
      p.attrs.department === "electronics" &&
      p.attrs.specs.some(
        (s) => (s.label.toLowerCase().includes("ram") || s.label.toLowerCase().includes("memory")) && s.value === v
      ),
  },
  {
    key: "storage",
    label: "Storage",
    options: (ps) =>
      uniq(
        ps.flatMap((p) =>
          p.attrs.department === "electronics"
            ? p.attrs.specs
                .filter(
                  (s) =>
                    s.label.toLowerCase().includes("storage") ||
                    s.label.toLowerCase().includes("capacity") ||
                    s.label.toLowerCase().includes("ssd")
                )
                .map((s) => s.value)
            : []
        )
      ),
    test: (p, v) =>
      p.attrs.department === "electronics" &&
      p.attrs.specs.some(
        (s) =>
          (s.label.toLowerCase().includes("storage") ||
            s.label.toLowerCase().includes("capacity") ||
            s.label.toLowerCase().includes("ssd")) &&
          s.value === v
      ),
  },
  {
    key: "use",
    label: "Best for",
    options: () =>
      ["study", "office", "gaming", "editing", "streaming", "calls"].map((u) => ({
        value: u,
        label: u[0].toUpperCase() + u.slice(1),
      })),
    test: (p, v) => p.attrs.department === "electronics" && !!p.attrs.bestFor?.some((b) => b.useCase === v && b.verdict === "best"),
  },
  {
    key: "warranty",
    label: "Warranty",
    options: () => [
      { value: "12", label: "1 Year" },
      { value: "24", label: "2 Years" },
      { value: "36", label: "3+ Years" },
    ],
    test: (p, v) =>
      p.attrs.department === "electronics" && (v === "36" ? p.attrs.warranty.months >= 36 : p.attrs.warranty.months === Number(v)),
  },
  {
    key: "installation",
    label: "Installation",
    options: () => [
      { value: "req", label: "Installation provided" },
      { value: "free", label: "Free installation" },
    ],
    test: (p, v) =>
      p.attrs.department === "electronics" &&
      !!(v === "free" ? p.attrs.installation?.required && p.attrs.installation?.fee === 0 : p.attrs.installation?.required),
  },
  {
    key: "refurbished",
    label: "Condition",
    options: () => [{ value: "refurb", label: "Certified Refurbished" }],
    test: (p) => p.attrs.department === "electronics" && !!p.attrs.refurbished,
  },
  {
    key: "exchange",
    label: "Exchange",
    options: () => [{ value: "eligible", label: "Exchange eligible" }],
    test: (p) => p.attrs.department === "electronics" && !!p.attrs.exchangeEligible,
  },
  {
    key: "stock",
    label: "Availability",
    options: () => [{ value: "in", label: "In stock only" }],
    test: (p, _v, c) => ["in_stock", "low"].includes(getStock(p.id, c.warehouseId).status),
  },
];

const SORT_OPTIONS = [
  { value: "featured", label: "Featured" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "rating", label: "Top Rated" },
  { value: "discount", label: "Biggest Discount" },
];

const SUGGESTED_SEARCHES = [
  "43 inch 4K Smart TV",
  "HP 14 laptop 16GB RAM",
  "Double door frost-free refrigerator",
  "5G smartphone with AMOLED display",
  "boAt noise cancelling earbuds",
  "Certified refurbished smartphones",
];

type ElecModalType = "suitability" | "compatibility" | "homeFit" | "warranty" | "repair" | "exchangePrep" | "compare" | null;

export function TechStudioView() {
  const { warehouseId, cityId, isMember, city, area } = useShopper();
  const now = useNow();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();

  const [q, setQ] = useState(sp.get("q") || "");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [elecModal, setElecModal] = useState<ElecModalType>(null);
  const [selectedProductForModal, setSelectedProductForModal] = useState<Product | null>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.electronics;
  const selCat = sp.get("c") || sp.get("type");
  const sortParam = sp.get("sort") ?? "featured";

  const allElec = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "electronics"),
    [warehouseId]
  );

  const elecCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "electronics"),
    []
  );

  const topCats = useMemo(() => topCategories("electronics"), []);

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    allElec.forEach((p) => {
      const top = topCategoryOf(p);
      if (top) map[top.id] = (map[top.id] || 0) + 1;
      map[p.categoryId] = (map[p.categoryId] || 0) + 1;
    });
    return map;
  }, [allElec]);

  const setParam = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp.toString());
    if (k === "c" || k === "type") {
      n.delete("type");
      if (v) n.set("c", v);
      else n.delete("c");
    } else {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    router.replace(`${path}${n.toString() ? "?" + n : ""}`, { scroll: false });
  };

  const activeDefs = ELEC_FILTERS.filter((f) => sp.get(f.key));

  const contextualForOptions = useMemo(() => {
    return allElec.filter((p) => {
      if (selCat && topCategoryOf(p)?.id !== selCat && p.categoryId !== selCat) return false;
      return true;
    });
  }, [allElec, selCat]);

  const filterGroups = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allElec;
    return ELEC_FILTERS.map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps),
    }));
  }, [allElec, contextualForOptions]);

  const activeFiltersMap = useMemo(() => {
    const map: Record<string, string> = {};
    ELEC_FILTERS.forEach((f) => {
      const v = sp.get(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [sp]);

  const handleApplyFilters = (newFilters: Record<string, string>) => {
    const n = new URLSearchParams(sp.toString());
    ELEC_FILTERS.forEach((f) => {
      if (newFilters[f.key]) n.set(f.key, newFilters[f.key]);
      else n.delete(f.key);
    });
    router.replace(`${path}${n.toString() ? "?" + n : ""}`, { scroll: false });
  };

  const filteredProducts = useMemo(() => {
    const queryLower = (sp.get("q") || "").trim().toLowerCase();
    const filtered = allElec.filter((p) => {
      if (selCat && topCategoryOf(p)?.id !== selCat && p.categoryId !== selCat) return false;
      if (queryLower) {
        const hit =
          p.name.toLowerCase().includes(queryLower) ||
          p.description.toLowerCase().includes(queryLower) ||
          brandName(p).toLowerCase().includes(queryLower) ||
          p.tags.some((t) => t.toLowerCase().includes(queryLower));
        if (!hit) return false;
      }
      return activeDefs.every((f) =>
        f.test(p, sp.get(f.key)!, {
          warehouseId,
          price: getPrice(p, cityId, isMember, now).finalPrice,
        })
      );
    });

    return filtered.sort((a, b) => {
      const aOut = getStock(a.id, warehouseId).status === "out" ? 1 : 0;
      const bOut = getStock(b.id, warehouseId).status === "out" ? 1 : 0;
      if (aOut !== bOut) return aOut - bOut;

      const pA = getPrice(a, cityId, isMember, now);
      const pB = getPrice(b, cityId, isMember, now);
      if (sortParam === "price_asc") return pA.finalPrice - pB.finalPrice;
      if (sortParam === "price_desc") return pB.finalPrice - pA.finalPrice;
      if (sortParam === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
      if (sortParam === "discount") return pB.discountPct - pA.discountPct;
      return 0;
    });
  }, [allElec, selCat, sp, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = elecCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Category: ${cat.name}` });
    }
    if (sp.get("q")) {
      pills.push({ key: "q", label: `Search: "${sp.get("q")}"` });
    }
    activeDefs.forEach((f) => {
      const val = sp.get(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allElec).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, elecCategories, sp, activeDefs, contextualForOptions, allElec]);

  const brands = brandsInDepartment("electronics").slice(0, 8);
  const DI = (name: string) => (Icons as unknown as Record<string, typeof Icons.Cpu>)[name] ?? Icons.Wrench;

  const openToolModal = (title: string) => {
    const rep = allElec[0] || getProductById("p-elec-001") || null;
    setSelectedProductForModal(rep);
    if (title === "Right device for you") setElecModal("suitability");
    else if (title === "Compatibility check") setElecModal("compatibility");
    else if (title === "Will it fit?") setElecModal("homeFit");
    else if (title === "Digital warranty") setElecModal("warranty");
    else if (title === "Repair and refurbished") setElecModal("repair");
  };

  return (
    <div className="min-h-screen bg-[#F7FAFC] text-[#0F172A] pb-16">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6">
        {/* ── STAGE 1: ELECTRONICS TECH STUDIO HERO ── */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#F4F8FD] via-[#EBF2FC] to-[#E3EEFA] border border-[#D4E2F4] p-6 sm:p-8 lg:p-10 shadow-sm">
          <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[#1D4ED8]/8 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full bg-[#075B36]/6 blur-3xl pointer-events-none" />

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0F172A] px-3 py-1 text-xs font-black tracking-wider text-[#93C5FD] uppercase shadow-xs">
                  <Cpu className="w-3.5 h-3.5 text-[#60A5FA]" />
                  HyperMart Tech Studio
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#0F172A] border border-[#D4E2F4]">
                  <MapPin className="w-3.5 h-3.5 text-[#075B36]" />
                  Free TV &amp; appliance install in {city.name} {area ? `· ${area.area}` : ""}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-black text-[#0F172A] tracking-tight leading-[1.1]">
                Smart hardware backed by{" "}
                <span className="text-[#1D4ED8] underline decoration-[#BFDBFE] decoration-4 underline-offset-4">
                  serial-linked warranties.
                </span>
              </h1>

              <p className="text-sm sm:text-base text-[#475569] max-w-2xl font-medium leading-relaxed">
                {page.subtitle} Verify home-fit dimensions, check cable compatibility, compare models side-by-side, and trade in your old device.
              </p>

              {/* Search Bar with Popular Electronics Suggestions */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  router.push(`/search?q=${encodeURIComponent(q)}&department=electronics`);
                }}
                className="relative flex items-center w-full max-w-xl rounded-2xl bg-white border-2 border-[#1D4ED8]/20 focus-within:border-[#1D4ED8] p-1.5 shadow-sm transition-all"
              >
                <Search className="w-5 h-5 ml-3 text-[#64748B] shrink-0" />
                <input
                  value={q}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setTimeout(() => setIsSearchFocused(false), 180)}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={page.searchPlaceholder}
                  className="w-full px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B] bg-transparent outline-none font-medium"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      if (sp.get("q")) setParam("q", null);
                    }}
                    className="grid h-7 w-7 place-items-center rounded-full hover:bg-neutral-100 text-[#64748B] cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white px-4 py-2.5 text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
                >
                  <span>Search</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

                {isSearchFocused && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#D4E2F4] bg-white p-2 shadow-xl">
                    <span className="block px-2.5 py-1 text-[10px] font-bold text-[#1D4ED8] uppercase tracking-wider">
                      Popular Electronics Searches
                    </span>
                    <div className="flex flex-col">
                      {SUGGESTED_SEARCHES.filter((t) => !q || t.toLowerCase().includes(q.toLowerCase()))
                        .slice(0, 5)
                        .map((term) => (
                          <button
                            key={term}
                            type="button"
                            onMouseDown={() => {
                              setQ(term);
                              router.push(`/search?q=${encodeURIComponent(term)}&department=electronics`);
                            }}
                            className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] text-left cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Search className="h-3 w-3 text-[#1D4ED8]" />
                              <span>{term}</span>
                            </span>
                            <ChevronRight className="h-3 w-3 text-[#64748B]" />
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </form>

              {/* Quick Hardware Chips */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-bold text-[#64748B]">Quick jump:</span>
                {topCats.slice(0, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setParam("c", selCat === c.id ? null : c.id);
                      setTimeout(() => document.getElementById("electronics-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-bold transition border cursor-pointer",
                      selCat === c.id
                        ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                        : "bg-white/90 text-[#0F172A] border-[#D4E2F4] hover:border-[#1D4ED8]/45"
                    )}
                  >
                    {c.name}
                  </button>
                ))}
                {allElec.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProductForModal(allElec[0]);
                      setElecModal("compare");
                    }}
                    className="rounded-full px-3 py-1 text-xs font-bold transition border bg-[#0F172A] text-[#93C5FD] border-[#0F172A] hover:bg-[#1E293B] cursor-pointer inline-flex items-center gap-1"
                  >
                    <Sliders className="w-3 h-3" />
                    Compare Models
                  </button>
                )}
              </div>
            </div>

            {/* Right Column: Hardware Showcase */}
            <div className="lg:col-span-5 grid grid-cols-3 gap-3 items-center">
              {allElec.slice(0, 3).map((p, idx) => (
                <Link
                  key={p.id}
                  href={`/product/${p.slug}`}
                  className={cn(
                    "group relative aspect-[3/4] overflow-hidden rounded-2xl bg-white border border-[#D4E2F4] shadow-sm hover:shadow-md transition-all",
                    idx === 1 ? "-translate-y-2 ring-2 ring-[#1D4ED8]/20" : "translate-y-2"
                  )}
                >
                  <ProductArt product={p} className="w-full h-full bg-[#F4F7FB] group-hover:scale-105 transition-transform" />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/40 to-transparent p-2.5 text-white">
                    <p className="text-[10px] font-bold uppercase tracking-wider opacity-85 truncate">{brandName(p)}</p>
                    <p className="text-xs font-extrabold truncate">{p.name}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* ── STAGE 1: HARDWARE AISLES STRIP ── */}
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-display font-extrabold text-[#0F172A] tracking-tight">
              Explore Electronics Categories
            </h2>
            <p className="text-xs sm:text-sm text-[#475569] font-medium">
              Every device includes serial tracking at packing, digital warranty storage, and expert service support.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            {topCats.map((cat) => {
              const sample = allElec.find((p) => topCategoryOf(p)?.id === cat.id);
              const count = countsByCategory[cat.id] ?? 0;
              const isOn = selCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setParam("c", isOn ? null : cat.id);
                    setTimeout(() => document.getElementById("electronics-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-2xl p-3 text-center border transition-all cursor-pointer",
                    isOn
                      ? "bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-md"
                      : "bg-white text-[#0F172A] border-[#DDE6F0] hover:border-[#1D4ED8]/45 hover:shadow-xs"
                  )}
                >
                  {sample && (
                    <div className="relative h-14 w-14 overflow-hidden rounded-xl bg-[#F4F7FB] border border-black/5">
                      <ProductArt product={sample} className="w-full h-full" />
                    </div>
                  )}
                  <div>
                    <span className="block text-xs font-extrabold leading-tight">{cat.name}</span>
                    <span className={cn("text-[10px] font-semibold", isOn ? "text-white/80" : "text-[#64748B]")}>
                      {count} items
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ── STAGE 1: INTERACTIVE DIAGNOSTIC TOOLS + EXCHANGE BANNER ── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {page.promiseStrip.map((s) => {
              const I = DI(s.icon);
              return (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => openToolModal(s.title)}
                  className="group flex flex-col justify-between gap-2 rounded-2xl bg-white border border-[#DDE6F0] p-3.5 text-left hover:border-[#1D4ED8]/50 hover:bg-[#F8FAFF] transition cursor-pointer"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#EFF6FF] text-[#1D4ED8] group-hover:scale-105 transition-transform">
                    <I className="h-4 w-4" />
                  </span>
                  <div>
                    <span className="block text-xs font-extrabold text-[#0F172A]">{s.title}</span>
                    <span className="block text-[11px] text-[#475569] leading-tight mt-0.5">{s.text}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-4 flex flex-col justify-between gap-3 rounded-2xl bg-[#0F172A] p-5 text-white shadow-sm">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#60A5FA]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#93C5FD] uppercase tracking-wider">
                <RefreshCw className="w-3 h-3" /> Device Trade-In
              </span>
              <h3 className="mt-2 text-base font-display font-extrabold">{page.sidePanel.title}</h3>
              <p className="mt-1 text-xs text-white/75 leading-relaxed">{page.sidePanel.text}</p>
            </div>
            <Link
              href={page.sidePanel.cta.href}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#60A5FA] px-4 py-2.5 text-xs font-extrabold text-[#0F172A] hover:bg-[#93C5FD] transition"
            >
              <span>{page.sidePanel.cta.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>

        {/* ── STAGE 2: CATEGORY EXPLORER ── */}
        <section className="pt-1">
          <DomainCategoryExplorer
            departmentName="Electronics & Appliances"
            categories={elecCategories}
            selectedCategoryId={selCat}
            onSelectCategory={(id) => setParam("c", id)}
            countsByCategory={countsByCategory}
            totalCount={allElec.length}
            theme={{
              accentBg: "bg-[#1D4ED8] text-white",
              accentText: "text-[#1D4ED8]",
              subActiveBg: "bg-[#EFF6FF]",
              subActiveBorder: "border-[#1D4ED8]",
              subActiveText: "text-[#1D4ED8]",
              hoverBorder: "hover:border-[#1D4ED8]/45",
            }}
          />
        </section>

        {/* ── STAGE 3: STICKY SPEC FILTER BAR, ACTIVE PILLS & CATALOG GRID ── */}
        <section id="electronics-catalog" className="flex flex-col gap-4">
          <div className="sticky top-[var(--header-h)] z-20 flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-2xl border border-[#DDE6F0] bg-[#F7FAFC]/95 backdrop-blur-md shadow-2xs">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                    : "bg-white text-[#0F172A] border-[#DDE6F0] hover:border-[#1D4ED8]/50"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All Filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-white text-[10px] font-black text-[#1D4ED8]">
                    {activeDefs.length}
                  </span>
                )}
              </button>

              <div className="hidden lg:flex items-center gap-2">
                {ELEC_FILTERS.slice(0, 6).map((f) => {
                  const currentVal = sp.get(f.key) ?? "";
                  const opts = f.options(contextualForOptions.length > 0 ? contextualForOptions : allElec);
                  if (opts.length === 0) return null;
                  return (
                    <label key={f.key} className="relative shrink-0">
                      <span className="sr-only">{f.label}</span>
                      <select
                        value={currentVal}
                        onChange={(e) => setParam(f.key, e.target.value || null)}
                        className={cn(
                          "h-9 appearance-none rounded-xl pl-3 pr-8 text-xs font-bold border outline-none transition cursor-pointer",
                          currentVal
                            ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                            : "bg-white text-[#0F172A] border-[#DDE6F0] hover:border-[#1D4ED8]/45"
                        )}
                      >
                        <option value="">{f.label}</option>
                        {opts.map((o) => (
                          <option key={o.value} value={o.value} className="text-[#0F172A] bg-white">
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className={cn(
                          "pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2",
                          currentVal ? "text-white" : "text-[#64748B]"
                        )}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <span className="text-xs font-bold text-[#475569] hidden sm:inline">
                {filteredProducts.length} devices
              </span>
              <label className="relative">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="h-9 appearance-none rounded-xl border border-[#DDE6F0] bg-white pl-3 pr-8 text-xs font-bold text-[#0F172A] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              </label>
            </div>
          </div>

          <DomainActiveFilterPills
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={() => router.replace(path, { scroll: false })}
            pillClassName="bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
          />

          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No devices match these specs in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={() => router.replace(path, { scroll: false })}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredProducts.map((p) => (
                <ElectronicsProductCard
                  key={p.id}
                  product={p}
                  onCompare={(prod) => {
                    setSelectedProductForModal(prod);
                    setElecModal("compare");
                  }}
                />
              ))}
            </div>
          )}

          {/* Top Brands Showcase */}
          <div className="mt-4 rounded-3xl bg-white border border-[#DDE6F0] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display font-extrabold text-base text-[#0F172A]">Authorised Tech Partners</h3>
              <Link
                href="/search?department=electronics"
                className="inline-flex items-center gap-1 text-xs font-bold text-[#1D4ED8] hover:underline"
              >
                See all <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
              {brands.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setParam("brand", sp.get("brand") === b.name ? null : b.name)}
                  className={cn(
                    "h-11 rounded-xl border px-2 text-xs font-extrabold transition cursor-pointer truncate",
                    sp.get("brand") === b.name
                      ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                      : "bg-[#F4F7FB] text-[#0F172A] border-[#DDE6F0] hover:border-[#1D4ED8]/45"
                  )}
                >
                  {b.name}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Floating Compare Devices Action */}
      {allElec.length > 1 && (
        <div className="fixed bottom-6 right-6 z-30 hidden sm:block">
          <button
            type="button"
            onClick={() => {
              setSelectedProductForModal(allElec[0]);
              setElecModal("compare");
            }}
            className="flex items-center gap-2 rounded-full bg-[#0F172A] text-white px-4 py-2.5 font-extrabold text-xs shadow-lg hover:bg-[#1E293B] transition active:scale-95 cursor-pointer border border-[#334155]"
          >
            <Sliders className="h-4 w-4 text-[#60A5FA]" />
            <span>Compare Devices ({allElec.length})</span>
          </button>
        </div>
      )}

      {/* Filter & Sort Drawers */}
      <FilterSheet
        open={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        groups={filterGroups}
        activeFilters={activeFiltersMap}
        onApply={handleApplyFilters}
        onClear={() => router.replace(path, { scroll: false })}
      />
      <SortSheet
        open={isSortOpen}
        onClose={() => setIsSortOpen(false)}
        options={SORT_OPTIONS}
        currentSort={sortParam}
        onSelectSort={(val) => setParam("sort", val === "featured" ? null : val)}
      />

      {/* All 7 Electronics Modals Preserved */}
      {(selectedProductForModal || allElec[0]) && (
        <>
          <SuitabilityModal
            open={elecModal === "suitability"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
            onOpenCompare={() => setElecModal("compare")}
          />
          <CompatibilityModal
            open={elecModal === "compatibility"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
            selection={{}}
            onSave={() => setElecModal(null)}
          />
          <HomeFitModal
            open={elecModal === "homeFit"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
            selection={{}}
            onSave={() => setElecModal(null)}
          />
          <WarrantyModal
            open={elecModal === "warranty"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
          />
          <RepairAndExchangeModal
            open={elecModal === "repair"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
            selection={{}}
            cityName={city.name}
            pincode={warehouseId || "560001"}
            onOpenExchangePrep={() => setElecModal("exchangePrep")}
          />
          <DeviceExchangePrepModal
            open={elecModal === "exchangePrep"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
            onBackToExchange={() => setElecModal("repair")}
          />
          <CompareDevicesModal
            open={elecModal === "compare"}
            onClose={() => setElecModal(null)}
            product={selectedProductForModal || allElec[0]}
          />
        </>
      )}
    </div>
  );
}

