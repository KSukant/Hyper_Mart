"use client";

import React, { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  SlidersHorizontal,
  Sparkles,
  Droplet,
  SearchX,
  ChevronDown,
} from "lucide-react";
import type { Category, Product } from "@/types";
import { useNow, useShopper } from "@/lib/hooks";
import {
  productsInCity,
  topCategoryOf,
  brandName,
  brandsInDepartment,
  getStock,
  getProductById,
  countDepartmentCategories,
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
import { FilterSheet, SortSheet } from "@/components/product/FilterSheet";
import { EmptyState, btn } from "@/components/ui/primitives";
import { DomainActiveFilterPills } from "@/components/shared/DomainActiveFilterPills";
import { DomainStoreLayout } from "@/components/shared/DomainStoreLayout";
import { DomainAisleNavigator } from "@/components/shared/DomainAisleNavigator";
import { DomainBrandsBar } from "@/components/shared/DomainBrandsBar";
import { DomainCompactHeaderBanner } from "@/components/shared/DomainCompactHeaderBanner";
import { DomainToolkitSection } from "@/components/shared/DomainToolkitSection";
import { DomainFacetSidebar, type FacetGroup } from "@/components/shared/DomainFacetSidebar";
import { scrollToSectionId } from "@/lib/scroll";
import { useDomainParams } from "@/lib/useDomainParams";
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
  const { sp, getParam, setParam, applyFilterMap, clearAllParams } = useDomainParams();

  const [q, setQ] = useState(getParam("q") || "");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [beautyModal, setBeautyModal] = useState<BeautyModalType>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.beauty;
  const selCat = getParam("c") || getParam("type");
  const sortParam = getParam("sort") ?? "featured";

  const allBeauty = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "beauty"),
    [warehouseId]
  );

  const beautyCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "beauty"),
    []
  );

  const countsByCategory = useMemo(
    () => countDepartmentCategories(allBeauty),
    [allBeauty]
  );

  const activeDefs = BEAUTY_FILTERS.filter((f) => getParam(f.key));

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
      const v = getParam(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [getParam]);

  const handleApplyFilters = (newFilters: Record<string, string>) => {
    applyFilterMap(
      BEAUTY_FILTERS.map((f) => f.key),
      newFilters
    );
  };

  const filteredProducts = useMemo(() => {
    const queryLower = (getParam("q") || "").trim().toLowerCase();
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
        f.test(p, getParam(f.key)!, {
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
  }, [allBeauty, selCat, getParam, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = beautyCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Aisle: ${cat.name}` });
    }
    const qVal = getParam("q");
    if (qVal) {
      pills.push({ key: "q", label: `Search: "${qVal}"` });
    }
    activeDefs.forEach((f) => {
      const val = getParam(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allBeauty).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, beautyCategories, getParam, activeDefs, contextualForOptions, allBeauty]);

  const brands = brandsInDepartment("beauty").slice(0, 8);
  const repProduct = allBeauty[0] || getProductById("p-beau-001");

  const handlePromiseClick = (title: string) => {
    if (title === "Sourcing shown" || title === "Returnable if sealed") setBeautyModal("trust");
    else if (title === "Ingredients and allergens") setBeautyModal("ingredients");
    else if (title === "See the shade on you") setBeautyModal("shade");
    else if (title === "Try a mini first") setBeautyModal("sample");
  };

  const beautySidebarGroups: FacetGroup[] = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allBeauty;
    return BEAUTY_FILTERS.filter((f) => f.key !== "brand").map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps),
      activeValue: getParam(f.key) ?? undefined,
      onSelect: (val) => setParam(f.key, val ?? null),
    }));
  }, [contextualForOptions, allBeauty, getParam, setParam]);

  return (
    <DomainStoreLayout
      domain="beauty"
      totalCount={allBeauty.length}
      heroSlot={
        <DomainCompactHeaderBanner
          domain="beauty"
          deliveryNote={`1–2 days · ${city.name}`}
          searchPlaceholder="Filter lipstick, serum, sunscreen, minis..."
          searchQuery={q}
          onSearchChange={(val) => {
            setQ(val);
            if (!val.trim() && getParam("q")) setParam("q", null);
          }}
          onSearchSubmit={(val) => {
            setParam("q", val.trim() || null);
            scrollToSectionId("catalog");
          }}
          onClearSearch={() => {
            if (getParam("q")) setParam("q", null);
          }}
          suggestions={SUGGESTED_SEARCHES}
          onSuggestionPick={(term) => {
            setParam("q", term);
            scrollToSectionId("catalog");
          }}
          actionsSlot={
            <>
              <button
                type="button"
                onClick={() => {
                  setParam("sample", getParam("sample") === "y" ? null : "y");
                  scrollToSectionId("catalog");
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition cursor-pointer shadow-xs",
                  getParam("sample") === "y"
                    ? "bg-white text-[#9C2F55] ring-2 ring-[#F3B7A0]"
                    : "bg-[#F3B7A0] hover:bg-[#f6c4b0] text-[#4F182C]"
                )}
              >
                <Droplet className="w-3.5 h-3.5" />
                <span>Mini Trials</span>
              </button>
              <Link
                href={page.sidePanel.cta.href}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 px-3 py-2 text-xs font-bold text-white transition"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#F3B7A0]" />
                <span>My Routine</span>
              </Link>
            </>
          }
        />
      }
      aislesSlot={
        <DomainAisleNavigator
          domain="beauty"
          categories={beautyCategories}
          products={allBeauty}
          selectedCategoryId={selCat}
          onSelectCategory={(id) => setParam("c", id)}
          countsByCategory={countsByCategory}
          scrollToCatalogOnSelect
        />
      }
      sidebarSlot={
        <DomainFacetSidebar
          domain="beauty"
          groups={beautySidebarGroups}
          activeCount={activePills.length}
          onClearAll={clearAllParams}
          totalMatching={filteredProducts.length}
          totalCatalog={allBeauty.length}
          unitLabel="formulas"
          featureCard={{
            badge: "Routine Conflict Guard",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      catalogSlot={
        <div id="beauty-catalog" className="flex flex-col gap-3">
          <div className="sticky top-[calc(var(--header-h)+8px)] z-20 flex flex-wrap items-center justify-between gap-2 py-2 px-3.5 rounded-xl border border-[#ECB5C7] bg-[#FCE3EC]/95 backdrop-blur-md shadow-2xs">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "lg:hidden inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#9C2F55] text-white border-[#9C2F55]"
                    : "bg-[#FFF7FA] text-[#2A1829] border-[#ECB5C7] hover:border-[#9C2F55]/50"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All Filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-[#F3B7A0] text-[10px] font-black text-[#4F182C]">
                    {activeDefs.length}
                  </span>
                )}
              </button>

              <div className="flex items-center gap-1.5">
                {[
                  { key: "shade", val: "y", label: "Has Shades" },
                  { key: "sample", val: "y", label: "Mini Trials" },
                  { key: "heat", val: "heat", label: "Cool Transport" },
                ].map((chip) => {
                  const active = getParam(chip.key) === chip.val;
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => setParam(chip.key, active ? null : chip.val)}
                      className={cn(
                        "rounded-lg px-2.5 py-1.5 text-xs font-bold border transition cursor-pointer whitespace-nowrap",
                        active
                          ? "bg-[#9C2F55] text-white border-[#9C2F55]"
                          : "bg-[#FFF7FA] text-[#2A1829] border-[#ECB5C7] hover:border-[#9C2F55]/50"
                      )}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <span className="text-xs font-bold text-[#9C2F55] hidden sm:inline whitespace-nowrap">
                Showing {filteredProducts.length} of {allBeauty.length} formulas
              </span>
              <label className="relative shrink-0">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="h-8 appearance-none rounded-lg border border-[#ECB5C7] bg-[#FFF7FA] pl-2.5 pr-7 text-xs font-bold text-[#2A1829] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9C2F55]" />
              </label>
            </div>
          </div>

          <DomainActiveFilterPills
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
            pillClassName="bg-[#FEF0F5] text-[#9C2F55] border-[#ECB5C7]"
          />

          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No beauty products match these filters in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={clearAllParams}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredProducts.map((p) => (
                <BeautyProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </div>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="beauty"
          heading="Ingredient, Shade & Sample Tools"
          items={page.promiseStrip}
          highlights={[
            { icon: "BadgeCheck", title: "Direct Sourced", subtitle: "Authorised batch proof" },
            { icon: "Palette", title: "Full INCI & Shade", subtitle: "Allergens & undertones listed" },
            { icon: "ShieldCheck", title: "Sealed Cool Transit", subtitle: "Temp-protected formulas" },
          ]}
          infoNote={page.infoBar}
          onItemClick={handlePromiseClick}
          sideCard={{
            badge: "Routine Conflict Guard",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      brandsSlot={
        <DomainBrandsBar
          domain="beauty"
          title="Brands"
          exploreHref="/search?department=beauty"
          brands={brands.map((b) => b.name)}
          selectedBrand={getParam("brand")}
          onSelectBrand={(b) => setParam("brand", b ?? null)}
        />
      }
      modalsSlot={
        <>
          <FilterSheet
            open={isFilterOpen}
            onClose={() => setIsFilterOpen(false)}
            groups={filterGroups}
            activeFilters={activeFiltersMap}
            onApply={handleApplyFilters}
            onClear={clearAllParams}
          />
          <SortSheet
            open={isSortOpen}
            onClose={() => setIsSortOpen(false)}
            options={SORT_OPTIONS}
            currentSort={sortParam}
            onSelectSort={(val) => setParam("sort", val === "featured" ? null : val)}
          />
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
        </>
      }
    />
  );
}
