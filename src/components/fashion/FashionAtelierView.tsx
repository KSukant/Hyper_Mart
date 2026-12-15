"use client";

import React, { useMemo, useState, useEffect } from "react";
import {
  SlidersHorizontal,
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
  countDepartmentCategories,
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { FilterSheet, SortSheet } from "@/components/product/FilterSheet";
import { getProductPhotoSrc } from "@/components/product/ProductArt";
import { EmptyState, btn } from "@/components/ui/primitives";
import { DomainActiveFilterPills } from "@/components/shared/DomainActiveFilterPills";
import { DomainStoreLayout } from "@/components/shared/DomainStoreLayout";
import { DomainAisleNavigator } from "@/components/shared/DomainAisleNavigator";
import { DomainBrandsBar } from "@/components/shared/DomainBrandsBar";
import { DomainToolkitSection } from "@/components/shared/DomainToolkitSection";
import { DomainFacetDropdownBar } from "@/components/shared/DomainFacetDropdownBar";
import type { FacetGroup } from "@/components/shared/DomainFacetSidebar";
import { FashionMasthead } from "@/components/shared/DomainMastheads";
import { RevealGrid } from "@/components/shared/RevealGrid";
import { scrollToSectionId } from "@/lib/scroll";
import { useDomainParams } from "@/lib/useDomainParams";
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

// Brand lives only in "Shop by house" and rental only in the masthead,
// so the facet surfaces leave both out.
const FASHION_FACET_DEFS = FASHION_FILTERS.filter((f) => f.key !== "brand" && f.key !== "rentable");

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
  const { warehouseId, cityId, isMember, city } = useShopper();
  const now = useNow();
  const { sp, getParam, setParam, applyFilterMap, clearAllParams } = useDomainParams();

  const [q, setQ] = useState(getParam("q") || "");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [fashionModal, setFashionModal] = useState<FashionFeatureType | null>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.fashion;
  const selCat = getParam("c") || getParam("type");
  const sortParam = getParam("sort") ?? "featured";

  const allFashion = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "fashion"),
    [warehouseId]
  );

  const fashionCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "fashion"),
    []
  );

  const countsByCategory = useMemo(
    () => countDepartmentCategories(allFashion),
    [allFashion]
  );

  const activeDefs = FASHION_FILTERS.filter((f) => getParam(f.key));

  const contextualForOptions = useMemo(() => {
    return allFashion.filter((p) => {
      if (selCat && topCategoryOf(p)?.id !== selCat && p.categoryId !== selCat) return false;
      const g = getParam("gender");
      if (g && p.attrs.department === "fashion" && p.attrs.gender !== g) return false;
      return true;
    });
  }, [allFashion, selCat, getParam]);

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
      const v = getParam(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [getParam]);

  const filteredProducts = useMemo(() => {
    const queryLower = (getParam("q") || "").trim().toLowerCase();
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
  }, [allFashion, selCat, getParam, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = fashionCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Aisle: ${cat.name}` });
    }
    const qVal = getParam("q");
    if (qVal) {
      pills.push({ key: "q", label: `Search: "${qVal}"` });
    }
    activeDefs.forEach((f) => {
      const val = getParam(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allFashion).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, fashionCategories, getParam, activeDefs, contextualForOptions, allFashion]);

  const brands = brandsInDepartment("fashion").slice(0, 8);

  const handlePromiseClick = (title: string) => {
    if (title === "Rent for occasions") {
      setParam("rentable", "1");
      scrollToSectionId("catalog");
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

  const swatchLookup = useMemo(() => {
    const map = new Map<string, string>();
    allFashion.forEach((p) => {
      if (p.attrs.department === "fashion") {
        p.attrs.colours.forEach((c) => map.set(c.name, c.hex));
      }
    });
    return map;
  }, [allFashion]);

  const fashionFacetGroups: FacetGroup[] = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allFashion;
    return FASHION_FACET_DEFS.map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps).map((o) => ({
        value: o.value,
        label: o.label,
        swatchHex: f.key === "colour" ? swatchLookup.get(o.value) : undefined,
      })),
      activeValue: getParam(f.key) ?? undefined,
      onSelect: (val) => setParam(f.key, val ?? null),
    }));
  }, [contextualForOptions, allFashion, swatchLookup, getParam, setParam]);

  const sheetGroups = filterGroups.filter((g) => g.key !== "brand" && g.key !== "rentable");
  const sheetKeys = sheetGroups.map((g) => g.key);

  const collage = useMemo(() => {
    const picked: Product[] = [];
    const seenTop = new Set<string>();
    for (const p of allFashion) {
      if (picked.length === 3) break;
      const top = topCategoryOf(p)?.id ?? p.categoryId;
      if (seenTop.has(top) || !getProductPhotoSrc(p)) continue;
      seenTop.add(top);
      picked.push(p);
    }
    for (const p of allFashion) {
      if (picked.length === 3) break;
      if (!picked.includes(p) && getProductPhotoSrc(p)) picked.push(p);
    }
    return picked;
  }, [allFashion]);

  const rentableOn = getParam("rentable") === "1";
  const fitTools = page.promiseStrip.filter((item) => item.title !== "Rent for occasions");
  const palette = DOMAIN_COLOR_SETS.fashion;

  return (
    <DomainStoreLayout
      domain="fashion"
      heroSlot={
        <FashionMasthead
          deliveryNote={`2–3 days · ${city.name}`}
          collage={collage}
          rental={{
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            active: rentableOn,
            onToggle: () => {
              setParam("rentable", rentableOn ? null : "1");
              scrollToSectionId("catalog");
            },
          }}
          search={{
            value: q,
            onChange: (val) => {
              setQ(val);
              if (!val.trim() && getParam("q")) setParam("q", null);
            },
            onSubmit: (val) => {
              setParam("q", val.trim() || null);
              scrollToSectionId("catalog");
            },
            onClear: () => {
              if (getParam("q")) setParam("q", null);
            },
            placeholder: "Search kurta, silk saree, denim, footwear...",
            suggestions: SUGGESTED_SEARCHES,
            onSuggestionPick: (term) => {
              setParam("q", term);
              scrollToSectionId("catalog");
            },
          }}
        />
      }
      aislesSlot={
        <div className="mx-auto w-full max-w-[1680px] px-4 pt-5 sm:px-6 sm:pt-7 lg:px-8">
          <DomainAisleNavigator
            domain="fashion"
            variant="tiles"
            categories={fashionCategories}
            products={allFashion}
            selectedCategoryId={selCat}
            onSelectCategory={(id) => setParam("c", id)}
            countsByCategory={countsByCategory}
            scrollToCatalogOnSelect
          />
        </div>
      }
      catalogSlot={
        <div id="fashion-catalog" className="flex flex-col gap-4">
          <div
            className="sticky top-[calc(var(--header-h)+8px)] z-20 flex items-center gap-2 rounded-2xl border p-1.5 shadow-2xs"
            style={{ backgroundColor: `${palette.cardBg}F2`, borderColor: palette.cardBorder }}
          >
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto lg:overflow-visible">
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "lg:hidden inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#6B2E5F] text-white border-[#6B2E5F]"
                    : "bg-white text-[#2E1529] border-[#D9B6D3]"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 min-w-4 px-1 place-items-center rounded-full bg-[#D99B26] text-[10px] font-black text-[#4A2B09]">
                    {activeDefs.length}
                  </span>
                )}
              </button>
              {["women", "men", "kids"].map((g) => {
                const active = getParam("gender") === g;
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setParam("gender", active ? null : g)}
                    className={cn(
                      "lg:hidden min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold border capitalize transition cursor-pointer whitespace-nowrap",
                      active
                        ? "bg-[#6B2E5F] text-white border-[#6B2E5F]"
                        : "bg-white text-[#2E1529] border-[#D9B6D3]"
                    )}
                  >
                    {g}
                  </button>
                );
              })}
              <DomainFacetDropdownBar domain="fashion" groups={fashionFacetGroups} className="hidden lg:flex" />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="whitespace-nowrap text-xs font-bold text-[#6B2E5F]">
                {filteredProducts.length} of {allFashion.length}
                <span className="hidden sm:inline"> styles</span>
              </span>
              <label className="relative shrink-0">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="min-h-9 max-w-[120px] sm:max-w-none appearance-none rounded-full border border-[#D9B6D3] bg-white pl-3 pr-7 text-xs font-bold text-[#2E1529] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B2E5F]" />
              </label>
            </div>
          </div>

          <DomainActiveFilterPills
            domain="fashion"
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
          />

          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No styles match these filters in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={clearAllParams}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <RevealGrid columns={4} className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4 sm:gap-6">
              {filteredProducts.map((p) => (
                <FashionProductCard key={p.id} product={p} />
              ))}
            </RevealGrid>
          )}
        </div>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="fashion"
          variant="fitting"
          eyebrow="The fitting room"
          heading="Fit, fabric & true colour"
          items={fitTools}
          infoNote={page.infoBar}
          onItemClick={handlePromiseClick}
        />
      }
      brandsSlot={
        <DomainBrandsBar
          domain="fashion"
          title="Shop by house"
          exploreHref="/search?department=fashion"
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
            groups={sheetGroups}
            activeFilters={activeFiltersMap}
            onApply={(newFilters) => applyFilterMap(sheetKeys, newFilters)}
            onClear={clearAllParams}
          />
          <SortSheet
            open={isSortOpen}
            onClose={() => setIsSortOpen(false)}
            options={SORT_OPTIONS}
            currentSort={sortParam}
            onSelectSort={(val) => setParam("sort", val === "featured" ? null : val)}
          />
          <FashionFeatureModal
            type={fashionModal}
            onClose={() => setFashionModal(null)}
            onSelectRentable={() => {
              setFashionModal(null);
              setParam("rentable", "1");
              scrollToSectionId("catalog");
            }}
          />
        </>
      }
    />
  );
}
