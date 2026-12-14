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
  Sparkles,
  Droplet,
  MapPin,
  SearchX,
  ChevronDown,
  ShieldCheck,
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
import { BeautyProductCard } from "./BeautyProductCard";
import { BeautyTrustModal } from "@/components/pdp/modals/BeautyTrustModal";
import { IngredientsAndSafetyModal } from "@/components/pdp/modals/IngredientsAndSafetyModal";
import { ShadeAndSuitabilityModal } from "@/components/pdp/modals/ShadeAndSuitabilityModal";
import { SampleOrFullSizeModal } from "@/components/pdp/modals/SampleOrFullSizeModal";
import { cn } from "@/lib/cn";

type Opt = { value: string; label: string };
type FilterDef = {
  key: string;
  label: string;
  options: (ps: Product[]) => Opt[];
  test: (p: Product, v: string, ctx: { warehouseId: string; price: number }) => boolean;
};

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort().map((v) => ({ value: v, label: v }));

const BEAUTY_FILTERS: FilterDef[] = [
  {
    key: "skin",
    label: "Skin type",
    options: () => ["oily", "dry", "combination", "normal", "sensitive"].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
    test: (p, v) => p.attrs.department === "beauty" && !!p.attrs.skinTypes?.includes(v as "oily"),
  },
  {
    key: "hair",
    label: "Hair type",
    options: () => ["straight", "wavy", "curly", "all"].map((h) => ({ value: h, label: h[0].toUpperCase() + h.slice(1) })),
    test: (p, v) =>
      p.attrs.department === "beauty" && !!(p.attrs.hairTypes?.includes(v as "all") || p.attrs.hairTypes?.includes("all")),
  },
  {
    key: "shade",
    label: "Shades",
    options: () => [{ value: "y", label: "Has shades" }],
    test: (p) => p.attrs.department === "beauty" && !!p.attrs.shades?.length,
  },
  {
    key: "brand",
    label: "Brand",
    options: (ps) => uniq(ps.map(brandName)),
    test: (p, v) => brandName(p) === v,
  },
  {
    key: "sample",
    label: "Mini available",
    options: () => [{ value: "y", label: "Mini / sample available" }],
    test: (p) => p.attrs.department === "beauty" && !!p.attrs.sampleProductId,
  },
  {
    key: "heat",
    label: "Handling",
    options: () => [{ value: "heat", label: "Heat-sensitive cool transport" }],
    test: (p) => p.attrs.department === "beauty" && !!p.attrs.heatSensitive,
  },
  {
    key: "price",
    label: "Price",
    options: () => [
      { value: "lt4", label: "Under ₹400" },
      { value: "ge4", label: "₹400 and above" },
    ],
    test: (_p, v, c) => (v === "lt4" ? c.price < 400 : c.price >= 400),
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
  "Moisturizing Matte Lipstick",
  "Minimalist Niacinamide Serum",
  "Maybelline Fit Me Foundation",
  "Cetaphil Gentle Skin Cleanser",
  "Heat-sensitive skincare",
];

type BeautyModalType = "trust" | "ingredients" | "shade" | "sample" | null;

export function BeautySanctuaryView() {
  const { warehouseId, cityId, isMember, city, area } = useShopper();
  const now = useNow();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();

  const [q, setQ] = useState(sp.get("q") || "");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [beautyModal, setBeautyModal] = useState<BeautyModalType>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.beauty;
  const selCat = sp.get("c") || sp.get("type");
  const sortParam = sp.get("sort") ?? "featured";

  const allBeauty = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "beauty"),
    [warehouseId]
  );

  const beautyCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "beauty"),
    []
  );

  const topCats = useMemo(() => topCategories("beauty"), []);

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    allBeauty.forEach((p) => {
      const top = topCategoryOf(p);
      if (top) map[top.id] = (map[top.id] || 0) + 1;
      map[p.categoryId] = (map[p.categoryId] || 0) + 1;
    });
    return map;
  }, [allBeauty]);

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

  const activeDefs = BEAUTY_FILTERS.filter((f) => sp.get(f.key));

  const contextualForOptions = useMemo(() => {
    return allBeauty.filter((p) => {
      if (selCat && topCategoryOf(p)?.id !== selCat && p.categoryId !== selCat) return false;
      return true;
    });
  }, [allBeauty, selCat]);

  const filterGroups = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allBeauty;
    return BEAUTY_FILTERS.map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps),
    }));
  }, [allBeauty, contextualForOptions]);

  const activeFiltersMap = useMemo(() => {
    const map: Record<string, string> = {};
    BEAUTY_FILTERS.forEach((f) => {
      const v = sp.get(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [sp]);

  const handleApplyFilters = (newFilters: Record<string, string>) => {
    const n = new URLSearchParams(sp.toString());
    BEAUTY_FILTERS.forEach((f) => {
      if (newFilters[f.key]) n.set(f.key, newFilters[f.key]);
      else n.delete(f.key);
    });
    router.replace(`${path}${n.toString() ? "?" + n : ""}`, { scroll: false });
  };

  const filteredProducts = useMemo(() => {
    const queryLower = (sp.get("q") || "").trim().toLowerCase();
    const filtered = allBeauty.filter((p) => {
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
  }, [allBeauty, selCat, sp, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = beautyCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Aisle: ${cat.name}` });
    }
    if (sp.get("q")) {
      pills.push({ key: "q", label: `Search: "${sp.get("q")}"` });
    }
    activeDefs.forEach((f) => {
      const val = sp.get(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allBeauty).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, beautyCategories, sp, activeDefs, contextualForOptions, allBeauty]);

  const brands = brandsInDepartment("beauty").slice(0, 8);
  const DI = (name: string) => (Icons as unknown as Record<string, typeof Icons.Droplet>)[name] ?? Icons.Sparkles;
  const repProduct = allBeauty[0] || getProductById("p-beau-001");

  const handlePromiseClick = (title: string) => {
    if (title === "Sourcing shown" || title === "Returnable if sealed") setBeautyModal("trust");
    else if (title === "Ingredients and allergens") setBeautyModal("ingredients");
    else if (title === "See the shade on you") setBeautyModal("shade");
    else if (title === "Try a mini first") setBeautyModal("sample");
  };

  return (
    <div className="min-h-screen bg-[#FCF8FC] text-[#2A1829] pb-16">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6">
        {/* ── STAGE 1: BEAUTY SANCTUARY HERO ── */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#FDF8FA] via-[#F9EFFA] to-[#F2E6F7] border border-[#E7D8EE] p-6 sm:p-8 lg:p-10 shadow-sm">
          <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[#7E22CE]/8 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full bg-[#075B36]/6 blur-3xl pointer-events-none" />

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#7E22CE] px-3 py-1 text-xs font-black tracking-wider text-white uppercase shadow-xs">
                  <Sparkles className="w-3.5 h-3.5 text-[#FDE68A]" />
                  HyperMart Beauty Sanctuary
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#2A1829] border border-[#E7D8EE]">
                  <MapPin className="w-3.5 h-3.5 text-[#075B36]" />
                  Sealed &amp; cool-slot delivery in {city.name} {area ? `· ${area.area}` : ""}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-black text-[#2A1829] tracking-tight leading-[1.1]">
                Authorised formulas with{" "}
                <span className="text-[#7E22CE] underline decoration-[#E9D5FF] decoration-4 underline-offset-4">
                  transparent INCI &amp; shades.
                </span>
              </h1>

              <p className="text-sm sm:text-base text-[#5B495B] max-w-2xl font-medium leading-relaxed">
                {page.subtitle} Every product shows batch verification, full ingredient lists, undertone shade previews, and cool-transport handling.
              </p>

              {/* Search Bar with Beauty Suggestions */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  router.push(`/search?q=${encodeURIComponent(q)}&department=beauty`);
                }}
                className="relative flex items-center w-full max-w-xl rounded-2xl bg-white border-2 border-[#7E22CE]/20 focus-within:border-[#7E22CE] p-1.5 shadow-sm transition-all"
              >
                <Search className="w-5 h-5 ml-3 text-[#6E5A6D] shrink-0" />
                <input
                  value={q}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setTimeout(() => setIsSearchFocused(false), 180)}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={page.searchPlaceholder}
                  className="w-full px-3 py-2 text-sm text-[#2A1829] placeholder:text-[#6E5A6D] bg-transparent outline-none font-medium"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      if (sp.get("q")) setParam("q", null);
                    }}
                    className="grid h-7 w-7 place-items-center rounded-full hover:bg-neutral-100 text-[#6E5A6D] cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#7E22CE] hover:bg-[#6B21A8] text-white px-4 py-2.5 text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
                >
                  <span>Search</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

                {isSearchFocused && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#E7D8EE] bg-white p-2 shadow-xl">
                    <span className="block px-2.5 py-1 text-[10px] font-bold text-[#7E22CE] uppercase tracking-wider">
                      Popular Beauty Searches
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
                              router.push(`/search?q=${encodeURIComponent(term)}&department=beauty`);
                            }}
                            className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-[#2A1829] hover:bg-[#FAF6FC] text-left cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Search className="h-3 w-3 text-[#7E22CE]" />
                              <span>{term}</span>
                            </span>
                            <ChevronRight className="h-3 w-3 text-[#6E5A6D]" />
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </form>

              {/* Quick Beauty Chips */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-bold text-[#6E5A6D]">Quick jump:</span>
                {topCats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setParam("c", selCat === c.id ? null : c.id);
                      setTimeout(() => document.getElementById("beauty-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-bold transition border cursor-pointer",
                      selCat === c.id
                        ? "bg-[#7E22CE] text-white border-[#7E22CE]"
                        : "bg-white/90 text-[#2A1829] border-[#E7D8EE] hover:border-[#7E22CE]/45"
                    )}
                  >
                    {c.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setParam("sample", sp.get("sample") === "y" ? null : "y");
                    setTimeout(() => document.getElementById("beauty-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-bold transition border cursor-pointer inline-flex items-center gap-1",
                    sp.get("sample") === "y"
                      ? "bg-[#2A1829] text-[#FDE68A] border-[#2A1829]"
                      : "bg-[#FDF2F8] text-[#9D174D] border-[#FBCFE8]"
                  )}
                >
                  <Droplet className="w-3 h-3" />
                  Minis &amp; Samples
                </button>
              </div>
            </div>

            {/* Right Column: Curated Beauty Highlights */}
            <div className="lg:col-span-5 grid grid-cols-3 gap-3 items-center">
              {allBeauty.slice(0, 3).map((p, idx) => (
                <Link
                  key={p.id}
                  href={`/product/${p.slug}`}
                  className={cn(
                    "group relative aspect-[3/4] overflow-hidden rounded-2xl bg-white border border-[#E7D8EE] shadow-sm hover:shadow-md transition-all",
                    idx === 1 ? "-translate-y-2 ring-2 ring-[#7E22CE]/20" : "translate-y-2"
                  )}
                >
                  <ProductArt product={p} className="w-full h-full bg-[#FAF6FC] group-hover:scale-105 transition-transform" />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#2A1829]/85 via-[#2A1829]/40 to-transparent p-2.5 text-white">
                    <p className="text-[10px] font-bold uppercase tracking-wider opacity-85 truncate">{brandName(p)}</p>
                    <p className="text-xs font-extrabold truncate">{p.name}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* ── STAGE 1: BEAUTY AISLES STRIP ── */}
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-display font-extrabold text-[#2A1829] tracking-tight">
              Shop by Beauty Ritual
            </h2>
            <p className="text-xs sm:text-sm text-[#5B495B] font-medium">
              Sourced directly from brands or authorised distributors with verified expiry &amp; patch-test guidance.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {topCats.map((cat) => {
              const sample = allBeauty.find((p) => topCategoryOf(p)?.id === cat.id);
              const count = countsByCategory[cat.id] ?? 0;
              const isOn = selCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setParam("c", isOn ? null : cat.id);
                    setTimeout(() => document.getElementById("beauty-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl p-3 text-left border transition-all cursor-pointer",
                    isOn
                      ? "bg-[#7E22CE] text-white border-[#7E22CE] shadow-md"
                      : "bg-white text-[#2A1829] border-[#EADDF0] hover:border-[#7E22CE]/45 hover:shadow-xs"
                  )}
                >
                  {sample && (
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#FAF6FC] border border-black/5">
                      <ProductArt product={sample} className="w-full h-full" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold truncate">{cat.name}</span>
                    <span className={cn("text-xs font-semibold", isOn ? "text-white/80" : "text-[#6E5A6D]")}>
                      {count} products
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ── STAGE 1: INTERACTIVE SAFETY & SHADE TOOLS + ROUTINE BUILDER BANNER ── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {page.promiseStrip.map((s) => {
              const I = DI(s.icon);
              return (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => handlePromiseClick(s.title)}
                  className="group flex flex-col justify-between gap-2 rounded-2xl bg-white border border-[#EADDF0] p-3.5 text-left hover:border-[#7E22CE]/50 hover:bg-[#FAF6FC] transition cursor-pointer"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#F3E8FF] text-[#7E22CE] group-hover:scale-105 transition-transform">
                    <I className="h-4 w-4" />
                  </span>
                  <div>
                    <span className="block text-xs font-extrabold text-[#2A1829]">{s.title}</span>
                    <span className="block text-[11px] text-[#5B495B] leading-tight mt-0.5">{s.text}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-4 flex flex-col justify-between gap-3 rounded-2xl bg-[#2A1829] p-5 text-white shadow-sm">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E9D5FF]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#E9D5FF] uppercase tracking-wider">
                <ShieldCheck className="w-3 h-3" /> Routine Conflict Guard
              </span>
              <h3 className="mt-2 text-base font-display font-extrabold">{page.sidePanel.title}</h3>
              <p className="mt-1 text-xs text-white/75 leading-relaxed">{page.sidePanel.text}</p>
            </div>
            <Link
              href={page.sidePanel.cta.href}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E9D5FF] px-4 py-2.5 text-xs font-extrabold text-[#2A1829] hover:bg-[#D8B4FE] transition"
            >
              <span>{page.sidePanel.cta.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>

        {/* ── STAGE 2: CATEGORY EXPLORER ── */}
        <section className="pt-1">
          <DomainCategoryExplorer
            departmentName="Beauty & Personal Care"
            categories={beautyCategories}
            selectedCategoryId={selCat}
            onSelectCategory={(id) => setParam("c", id)}
            countsByCategory={countsByCategory}
            totalCount={allBeauty.length}
            theme={{
              accentBg: "bg-[#7E22CE] text-white",
              accentText: "text-[#7E22CE]",
              subActiveBg: "bg-[#F3E8FF]",
              subActiveBorder: "border-[#7E22CE]",
              subActiveText: "text-[#7E22CE]",
              hoverBorder: "hover:border-[#7E22CE]/45",
            }}
          />
        </section>

        {/* ── STAGE 3: STICKY BEAUTY FILTER BAR, ACTIVE PILLS & PRODUCT GRID ── */}
        <section id="beauty-catalog" className="flex flex-col gap-4">
          <div className="sticky top-[var(--header-h)] z-20 flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-2xl border border-[#EADDF0] bg-[#FCF8FC]/95 backdrop-blur-md shadow-2xs">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#7E22CE] text-white border-[#7E22CE]"
                    : "bg-white text-[#2A1829] border-[#EADDF0] hover:border-[#7E22CE]/50"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All Filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-white text-[10px] font-black text-[#7E22CE]">
                    {activeDefs.length}
                  </span>
                )}
              </button>

              <div className="hidden lg:flex items-center gap-2">
                {BEAUTY_FILTERS.slice(0, 6).map((f) => {
                  const currentVal = sp.get(f.key) ?? "";
                  const opts = f.options(contextualForOptions.length > 0 ? contextualForOptions : allBeauty);
                  return (
                    <label key={f.key} className="relative shrink-0">
                      <span className="sr-only">{f.label}</span>
                      <select
                        value={currentVal}
                        onChange={(e) => setParam(f.key, e.target.value || null)}
                        className={cn(
                          "h-9 appearance-none rounded-xl pl-3 pr-8 text-xs font-bold border outline-none transition cursor-pointer",
                          currentVal
                            ? "bg-[#7E22CE] text-white border-[#7E22CE]"
                            : "bg-white text-[#2A1829] border-[#EADDF0] hover:border-[#7E22CE]/45"
                        )}
                      >
                        <option value="">{f.label}</option>
                        {opts.map((o) => (
                          <option key={o.value} value={o.value} className="text-[#2A1829] bg-white">
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className={cn(
                          "pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2",
                          currentVal ? "text-white" : "text-[#6E5A6D]"
                        )}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <span className="text-xs font-bold text-[#5B495B] hidden sm:inline">
                {filteredProducts.length} formulas
              </span>
              <label className="relative">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="h-9 appearance-none rounded-xl border border-[#EADDF0] bg-white pl-3 pr-8 text-xs font-bold text-[#2A1829] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E5A6D]" />
              </label>
            </div>
          </div>

          <DomainActiveFilterPills
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={() => router.replace(path, { scroll: false })}
            pillClassName="bg-[#F3E8FF] text-[#7E22CE] border-[#E9D5FF]"
          />

          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No beauty products match these filters in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={() => router.replace(path, { scroll: false })}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredProducts.map((p) => (
                <BeautyProductCard key={p.id} product={p} />
              ))}
            </div>
          )}

          {/* Top Brands Showcase */}
          <div className="mt-4 rounded-3xl bg-white border border-[#EADDF0] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display font-extrabold text-base text-[#2A1829]">Authorised Beauty Brands</h3>
              <Link
                href="/search?department=beauty"
                className="inline-flex items-center gap-1 text-xs font-bold text-[#7E22CE] hover:underline"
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
                      ? "bg-[#7E22CE] text-white border-[#7E22CE]"
                      : "bg-[#FAF6FC] text-[#2A1829] border-[#EADDF0] hover:border-[#7E22CE]/45"
                  )}
                >
                  {b.name}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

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

      {/* Beauty Info Modals */}
      {repProduct && (
        <>
          <BeautyTrustModal
            open={beautyModal === "trust"}
            onClose={() => setBeautyModal(null)}
            product={repProduct}
            selection={{}}
          />
          <IngredientsAndSafetyModal
            open={beautyModal === "ingredients"}
            onClose={() => setBeautyModal(null)}
            product={repProduct}
            selection={{}}
          />
          <ShadeAndSuitabilityModal
            open={beautyModal === "shade"}
            onClose={() => setBeautyModal(null)}
            product={repProduct}
            selection={{}}
            onSelectShade={() => setBeautyModal(null)}
          />
          <SampleOrFullSizeModal
            open={beautyModal === "sample"}
            onClose={() => setBeautyModal(null)}
            product={repProduct}
            selection={{}}
            onSelectFormat={() => setBeautyModal(null)}
          />
        </>
      )}
    </div>
  );
}
