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
  Shirt,
  Ruler,
  Palette,
  Bell,
  Truck,
  RefreshCw,
  MapPin,
  SearchX,
  ChevronDown,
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
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
import { ProductArt } from "@/components/product/ProductArt";
import { FilterSheet, SortSheet } from "@/components/product/FilterSheet";
import { EmptyState, btn } from "@/components/ui/primitives";
import { DomainCategoryExplorer } from "@/components/shared/DomainCategoryExplorer";
import { DomainActiveFilterPills } from "@/components/shared/DomainActiveFilterPills";
import { FashionProductCard } from "./FashionProductCard";
import { FashionFeatureModal, type FashionFeatureType } from "./FashionFeatureModal";
import { cn } from "@/lib/cn";

type Opt = { value: string; label: string };
type FilterDef = {
  key: string;
  label: string;
  options: (ps: Product[]) => Opt[];
  test: (p: Product, v: string, ctx: { warehouseId: string; price: number }) => boolean;
};

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort().map((v) => ({ value: v, label: v }));

const FASHION_FILTERS: FilterDef[] = [
  {
    key: "gender",
    label: "Gender",
    options: () => [
      { value: "men", label: "Men" },
      { value: "women", label: "Women" },
      { value: "kids", label: "Kids" },
    ],
    test: (p, v) => p.attrs.department === "fashion" && p.attrs.gender === v,
  },
  {
    key: "rentable",
    label: "Occasion Rental",
    options: () => [{ value: "1", label: "Available to Rent" }],
    test: (p, v) => p.attrs.department === "fashion" && (v === "1" ? !!p.attrs.rentable : true),
  },
  {
    key: "size",
    label: "Size",
    options: (ps) => {
      const rawSizes = uniq(ps.flatMap((p) => (p.attrs.department === "fashion" ? p.attrs.sizes : [])));
      return rawSizes.map((s) => {
        const count = ps.filter((p) => p.attrs.department === "fashion" && p.attrs.sizes.includes(s.value)).length;
        return { value: s.value, label: count > 0 ? `${s.label} (${count})` : s.label };
      });
    },
    test: (p, v) => p.attrs.department === "fashion" && p.attrs.sizes.includes(v),
  },
  {
    key: "colour",
    label: "Colour",
    options: (ps) =>
      uniq(ps.flatMap((p) => (p.attrs.department === "fashion" ? p.attrs.colours.map((c) => c.name) : []))),
    test: (p, v) => p.attrs.department === "fashion" && p.attrs.colours.some((c) => c.name === v),
  },
  {
    key: "fit",
    label: "Fit",
    options: (ps) => uniq(ps.map((p) => (p.attrs.department === "fashion" ? p.attrs.fit : ""))),
    test: (p, v) => p.attrs.department === "fashion" && p.attrs.fit === v,
  },
  {
    key: "fabric",
    label: "Fabric",
    options: (ps) => uniq(ps.map((p) => (p.attrs.department === "fashion" ? p.attrs.fabric.split(",")[0] : ""))),
    test: (p, v) => p.attrs.department === "fashion" && p.attrs.fabric.toLowerCase().includes(v.toLowerCase()),
  },
  {
    key: "price",
    label: "Price",
    options: () => [
      { value: "lt1000", label: "Under ₹1,000" },
      { value: "1000to3000", label: "₹1,000–₹3,000" },
      { value: "gt3000", label: "Above ₹3,000" },
    ],
    test: (_p, v, c) =>
      v === "lt1000" ? c.price < 1000 : v === "1000to3000" ? c.price >= 1000 && c.price <= 3000 : c.price > 3000,
  },
  {
    key: "clearance",
    label: "Clearance",
    options: () => [{ value: "yes", label: "Clearance only" }],
    test: (p) => p.attrs.department === "fashion" && (p.attrs.clearance === true || p.tags.includes("clearance")),
  },
  {
    key: "stock",
    label: "Availability",
    options: () => [{ value: "in", label: "In stock only" }],
    test: (p, _v, c) => ["in_stock", "low"].includes(getStock(p.id, c.warehouseId).status),
  },
  {
    key: "rating",
    label: "Rating",
    options: () => [
      { value: "4", label: "4★ & above" },
      { value: "3", label: "3★ & above" },
    ],
    test: (p, v) => (p.rating ?? 0) >= Number(v),
  },
  {
    key: "brand",
    label: "Brand",
    options: (ps) => uniq(ps.map(brandName)),
    test: (p, v) => brandName(p) === v,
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
  "Men's cotton kurta",
  "Kanchipuram silk saree",
  "Wedding rental outfits",
  "Levi's 511 slim jeans",
  "Allen Solly formal shirt",
  "Biba cotton kurta set",
  "Puma running shoes",
];

export function FashionAtelierView() {
  const { warehouseId, cityId, isMember, city, area } = useShopper();
  const now = useNow();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();

  const [q, setQ] = useState(sp.get("q") || "");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [fashionModal, setFashionModal] = useState<FashionFeatureType | null>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.fashion;
  const selCat = sp.get("c") || sp.get("type");
  const sortParam = sp.get("sort") ?? "featured";

  const allFashion = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "fashion"),
    [warehouseId]
  );

  const fashionCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "fashion"),
    []
  );

  const topCats = useMemo(() => topCategories("fashion"), []);

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    allFashion.forEach((p) => {
      const top = topCategoryOf(p);
      if (top) map[top.id] = (map[top.id] || 0) + 1;
      map[p.categoryId] = (map[p.categoryId] || 0) + 1;
    });
    return map;
  }, [allFashion]);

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

  const activeDefs = FASHION_FILTERS.filter((f) => sp.get(f.key));

  const contextualForOptions = useMemo(() => {
    return allFashion.filter((p) => {
      if (selCat && topCategoryOf(p)?.id !== selCat && p.categoryId !== selCat) return false;
      const g = sp.get("gender");
      if (g && p.attrs.department === "fashion" && p.attrs.gender !== g) return false;
      return true;
    });
  }, [allFashion, selCat, sp]);

  const filterGroups = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allFashion;
    return FASHION_FILTERS.map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps),
    }));
  }, [allFashion, contextualForOptions]);

  const activeFiltersMap = useMemo(() => {
    const map: Record<string, string> = {};
    FASHION_FILTERS.forEach((f) => {
      const v = sp.get(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [sp]);

  const handleApplyFilters = (newFilters: Record<string, string>) => {
    const n = new URLSearchParams(sp.toString());
    FASHION_FILTERS.forEach((f) => {
      if (newFilters[f.key]) n.set(f.key, newFilters[f.key]);
      else n.delete(f.key);
    });
    router.replace(`${path}${n.toString() ? "?" + n : ""}`, { scroll: false });
  };

  const filteredProducts = useMemo(() => {
    const queryLower = (sp.get("q") || "").trim().toLowerCase();
    const filtered = allFashion.filter((p) => {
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
  }, [allFashion, selCat, sp, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = fashionCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Aisle: ${cat.name}` });
    }
    if (sp.get("q")) {
      pills.push({ key: "q", label: `Search: "${sp.get("q")}"` });
    }
    activeDefs.forEach((f) => {
      const val = sp.get(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allFashion).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, fashionCategories, sp, activeDefs, contextualForOptions, allFashion]);

  const brands = brandsInDepartment("fashion").slice(0, 8);
  const DI = (name: string) => (Icons as unknown as Record<string, typeof Icons.Shirt>)[name] ?? Icons.Sparkles;

  const handlePromiseClick = (title: string) => {
    if (title === "Rent for occasions") {
      setParam("rentable", "1");
      setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 60);
    } else if (title === "Check your fit") {
      setFashionModal("fit");
    } else if (title === "Fabric and feel") {
      setFashionModal("fabric");
    } else if (title === "True colour photos") {
      setFashionModal("color");
    } else if (title === "Size alerts") {
      setFashionModal("alerts");
    }
  };

  return (
    <div className="min-h-screen bg-[#FDFBF7] text-[#1C1917] pb-16">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6">
        {/* ── STAGE 1: FASHION ATELIER HERO ── */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#FDF8F4] via-[#FAF1EC] to-[#F7E8ED] border border-[#EDE0DC] p-6 sm:p-8 lg:p-10 shadow-sm">
          <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[#9D2449]/8 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full bg-[#075B36]/6 blur-3xl pointer-events-none" />

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#9D2449] px-3 py-1 text-xs font-black tracking-wider text-white uppercase shadow-xs">
                  <Sparkles className="w-3.5 h-3.5 text-[#FDE68A]" />
                  HyperMart Style Atelier
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/85 px-3 py-1 text-xs font-semibold text-[#1C1917] border border-[#EDE0DC]">
                  <MapPin className="w-3.5 h-3.5 text-[#075B36]" />
                  2–3 day delivery in {city.name} {area ? `· ${area.area}` : ""}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-black text-[#1C1917] tracking-tight leading-[1.1]">
                Tailored silhouettes &amp;{" "}
                <span className="text-[#9D2449] underline decoration-[#F5D0DC] decoration-4 underline-offset-4">
                  true-colour craftsmanship.
                </span>
              </h1>

              <p className="text-sm sm:text-base text-[#57534E] max-w-2xl font-medium leading-relaxed">
                {page.subtitle} Every piece lists fabric softness, GSM weight, daylight-verified colours, and effortless 7-day size exchanges.
              </p>

              {/* Search Bar with Popular Fashion Suggestions */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  router.push(`/search?q=${encodeURIComponent(q)}&department=fashion`);
                }}
                className="relative flex items-center w-full max-w-xl rounded-2xl bg-white border-2 border-[#9D2449]/20 focus-within:border-[#9D2449] p-1.5 shadow-sm transition-all"
              >
                <Search className="w-5 h-5 ml-3 text-[#78716C] shrink-0" />
                <input
                  value={q}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setTimeout(() => setIsSearchFocused(false), 180)}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={page.searchPlaceholder}
                  className="w-full px-3 py-2 text-sm text-[#1C1917] placeholder:text-[#78716C] bg-transparent outline-none font-medium"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      if (sp.get("q")) setParam("q", null);
                    }}
                    className="grid h-7 w-7 place-items-center rounded-full hover:bg-neutral-100 text-[#78716C] cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#9D2449] hover:bg-[#821C3B] text-white px-4 py-2.5 text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
                >
                  <span>Search</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

                {isSearchFocused && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#EDE0DC] bg-white p-2 shadow-xl">
                    <span className="block px-2.5 py-1 text-[10px] font-bold text-[#9D2449] uppercase tracking-wider">
                      Popular Fashion Searches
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
                              router.push(`/search?q=${encodeURIComponent(term)}&department=fashion`);
                            }}
                            className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#FAF6F4] text-left cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Search className="h-3 w-3 text-[#9D2449]" />
                              <span>{term}</span>
                            </span>
                            <ChevronRight className="h-3 w-3 text-[#78716C]" />
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </form>

              {/* Quick Style Chips */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-bold text-[#78716C]">Quick jump:</span>
                {topCats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setParam("c", selCat === c.id ? null : c.id);
                      setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-bold transition border cursor-pointer",
                      selCat === c.id
                        ? "bg-[#9D2449] text-white border-[#9D2449]"
                        : "bg-white/90 text-[#1C1917] border-[#EDE0DC] hover:border-[#9D2449]/40"
                    )}
                  >
                    {c.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setParam("rentable", sp.get("rentable") === "1" ? null : "1");
                    setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-bold transition border cursor-pointer inline-flex items-center gap-1",
                    sp.get("rentable") === "1"
                      ? "bg-[#1C1917] text-[#FDE68A] border-[#1C1917]"
                      : "bg-[#FFF8E6] text-[#8A5A00] border-[#F2D58A]"
                  )}
                >
                  <Sparkles className="w-3 h-3" />
                  Rentals
                </button>
              </div>
            </div>

            {/* Right Column: Curated Lookbook Collage */}
            <div className="lg:col-span-5 grid grid-cols-3 gap-3 items-center">
              {allFashion.slice(0, 3).map((p, idx) => (
                <Link
                  key={p.id}
                  href={`/product/${p.slug}`}
                  className={cn(
                    "group relative aspect-[3/4] overflow-hidden rounded-2xl bg-white border border-[#EDE0DC] shadow-sm hover:shadow-md transition-all",
                    idx === 1 ? "-translate-y-2 ring-2 ring-[#9D2449]/20" : "translate-y-2"
                  )}
                >
                  <ProductArt product={p} className="w-full h-full bg-[#FAF6F4] group-hover:scale-105 transition-transform" />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent p-2.5 text-white">
                    <p className="text-[10px] font-bold uppercase tracking-wider opacity-85 truncate">{brandName(p)}</p>
                    <p className="text-xs font-extrabold truncate">{p.name}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* ── STAGE 1: FASHION AISLES DESTINATION STRIP ── */}
        <section className="flex flex-col gap-3">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-xl sm:text-2xl font-display font-extrabold text-[#1C1917] tracking-tight">
                Shop by Style Aisle
              </h2>
              <p className="text-xs sm:text-sm text-[#57534E] font-medium">
                Handpicked wardrobes for festive occasions, everyday denim, footwear, and kids.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {topCats.map((cat) => {
              const sample = allFashion.find((p) => topCategoryOf(p)?.id === cat.id);
              const count = countsByCategory[cat.id] ?? 0;
              const isOn = selCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setParam("c", isOn ? null : cat.id);
                    setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className={cn(
                    "group flex items-center gap-3 rounded-2xl p-3 text-left border transition-all cursor-pointer",
                    isOn
                      ? "bg-[#9D2449] text-white border-[#9D2449] shadow-md"
                      : "bg-white text-[#1C1917] border-[#EDE0DC] hover:border-[#9D2449]/40 hover:shadow-xs"
                  )}
                >
                  {sample && (
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#FAF6F4] border border-black/5">
                      <ProductArt product={sample} className="w-full h-full" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold truncate">{cat.name}</span>
                    <span className={cn("text-xs font-semibold", isOn ? "text-white/80" : "text-[#78716C]")}>
                      {count} styles
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ── STAGE 1: INTERACTIVE FIT & FABRIC PROMISE TOOLS + OCCASION RENTAL BANNER ── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {page.promiseStrip.map((s) => {
              const I = DI(s.icon);
              return (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => handlePromiseClick(s.title)}
                  className="group flex flex-col justify-between gap-2 rounded-2xl bg-white border border-[#EDE0DC] p-3.5 text-left hover:border-[#9D2449]/50 hover:bg-[#FDF9FA] transition cursor-pointer"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#FCEEF2] text-[#9D2449] group-hover:scale-105 transition-transform">
                    <I className="h-4 w-4" />
                  </span>
                  <div>
                    <span className="block text-xs font-extrabold text-[#1C1917]">{s.title}</span>
                    <span className="block text-[11px] text-[#57534E] leading-tight mt-0.5">{s.text}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-4 flex flex-col justify-between gap-3 rounded-2xl bg-[#1C1917] p-5 text-white shadow-sm">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FDE68A]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#FDE68A] uppercase tracking-wider">
                <Sparkles className="w-3 h-3" /> Occasion Rental
              </span>
              <h3 className="mt-2 text-base font-display font-extrabold">{page.sidePanel.title}</h3>
              <p className="mt-1 text-xs text-white/75 leading-relaxed">{page.sidePanel.text}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setParam("rentable", "1");
                setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FDE68A] px-4 py-2.5 text-xs font-extrabold text-[#1C1917] hover:bg-[#FCD34D] transition cursor-pointer"
            >
              <span>{page.sidePanel.cta.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>

        {/* ── STAGE 2: 2-LEVEL CATEGORY EXPLORER ── */}
        <section className="pt-1">
          <DomainCategoryExplorer
            departmentName="Fashion & Apparel"
            categories={fashionCategories}
            selectedCategoryId={selCat}
            onSelectCategory={(id) => setParam("c", id)}
            countsByCategory={countsByCategory}
            totalCount={allFashion.length}
            theme={{
              accentBg: "bg-[#9D2449] text-white",
              accentText: "text-[#9D2449]",
              subActiveBg: "bg-[#FCEEF2]",
              subActiveBorder: "border-[#9D2449]",
              subActiveText: "text-[#9D2449]",
              hoverBorder: "hover:border-[#9D2449]/40",
            }}
          />
        </section>

        {/* ── STAGE 3: STICKY FILTER BAR, ACTIVE PILLS & FASHION CATALOG ── */}
        <section id="fashion-catalog" className="flex flex-col gap-4">
          {/* Sticky Filter & Sort Toolbar */}
          <div className="sticky top-[var(--header-h)] z-20 flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-2xl border border-[#EDE0DC] bg-[#FDFBF7]/95 backdrop-blur-md shadow-2xs">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {/* Mobile & Desktop All Filters Sheet Trigger */}
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#9D2449] text-white border-[#9D2449]"
                    : "bg-white text-[#1C1917] border-[#EDE0DC] hover:border-[#9D2449]/50"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All Filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-white text-[10px] font-black text-[#9D2449]">
                    {activeDefs.length}
                  </span>
                )}
              </button>

              {/* Desktop Inline Quick Dropdowns */}
              <div className="hidden lg:flex items-center gap-2">
                {FASHION_FILTERS.slice(0, 6).map((f) => {
                  const currentVal = sp.get(f.key) ?? "";
                  const opts = f.options(contextualForOptions.length > 0 ? contextualForOptions : allFashion);
                  return (
                    <label key={f.key} className="relative shrink-0">
                      <span className="sr-only">{f.label}</span>
                      <select
                        value={currentVal}
                        onChange={(e) => setParam(f.key, e.target.value || null)}
                        className={cn(
                          "h-9 appearance-none rounded-xl pl-3 pr-8 text-xs font-bold border outline-none transition cursor-pointer",
                          currentVal
                            ? "bg-[#9D2449] text-white border-[#9D2449]"
                            : "bg-white text-[#1C1917] border-[#EDE0DC] hover:border-[#9D2449]/45"
                        )}
                      >
                        <option value="">{f.label}</option>
                        {opts.map((o) => (
                          <option key={o.value} value={o.value} className="text-[#1C1917] bg-white">
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className={cn(
                          "pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2",
                          currentVal ? "text-white" : "text-[#78716C]"
                        )}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <span className="text-xs font-bold text-[#57534E] hidden sm:inline">
                {filteredProducts.length} styles
              </span>
              <label className="relative">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="h-9 appearance-none rounded-xl border border-[#EDE0DC] bg-white pl-3 pr-8 text-xs font-bold text-[#1C1917] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78716C]" />
              </label>
            </div>
          </div>

          {/* Active Filter Pills */}
          <DomainActiveFilterPills
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={() => router.replace(path, { scroll: false })}
            pillClassName="bg-[#FCEEF2] text-[#9D2449] border-[#F1C6D7]"
          />

          {/* Product Grid */}
          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No styles match these filters in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={() => router.replace(path, { scroll: false })}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredProducts.map((p) => (
                <FashionProductCard key={p.id} product={p} />
              ))}
            </div>
          )}

          {/* Top Brands Showcase Strip */}
          <div className="mt-4 rounded-3xl bg-white border border-[#EDE0DC] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display font-extrabold text-base text-[#1C1917]">Top Fashion Houses</h3>
              <Link
                href="/search?department=fashion"
                className="inline-flex items-center gap-1 text-xs font-bold text-[#9D2449] hover:underline"
              >
                Explore all <ArrowRight className="w-3.5 h-3.5" />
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
                      ? "bg-[#9D2449] text-white border-[#9D2449]"
                      : "bg-[#FAF6F4] text-[#1C1917] border-[#EDE0DC] hover:border-[#9D2449]/40"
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

      {/* Fashion Feature Modal */}
      <FashionFeatureModal
        type={fashionModal}
        onClose={() => setFashionModal(null)}
        onSelectRentable={() => {
          setFashionModal(null);
          setParam("rentable", "1");
          setTimeout(() => document.getElementById("fashion-catalog")?.scrollIntoView({ behavior: "smooth" }), 50);
        }}
      />
    </div>
  );
}

