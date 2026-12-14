"use client";

import React, { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  SlidersHorizontal,
  SearchX,
  ChevronDown,
  Sliders,
  RefreshCw,
  Wrench,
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
  const { sp, getParam, setParam, applyFilterMap, clearAllParams } = useDomainParams();

  const [q, setQ] = useState(getParam("q") || "");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [elecModal, setElecModal] = useState<ElecModalType>(null);
  const [selectedProductForModal, setSelectedProductForModal] = useState<Product | null>(null);

  useEffect(() => {
    setQ(sp.get("q") || "");
  }, [sp]);

  const page = departmentPages.electronics;
  const selCat = getParam("c") || getParam("type");
  const sortParam = getParam("sort") ?? "featured";

  const allElec = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "electronics"),
    [warehouseId]
  );

  const elecCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "electronics"),
    []
  );

  const countsByCategory = useMemo(
    () => countDepartmentCategories(allElec),
    [allElec]
  );

  const activeDefs = ELEC_FILTERS.filter((f) => getParam(f.key));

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
      const v = getParam(f.key);
      if (v) map[f.key] = v;
    });
    return map;
  }, [getParam]);

  const handleApplyFilters = (newFilters: Record<string, string>) => {
    applyFilterMap(
      ELEC_FILTERS.map((f) => f.key),
      newFilters
    );
  };

  const filteredProducts = useMemo(() => {
    const queryLower = (getParam("q") || "").trim().toLowerCase();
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
  }, [allElec, selCat, getParam, activeDefs, warehouseId, cityId, isMember, now, sortParam]);

  const activePills = useMemo(() => {
    const pills: { key: string; label: string }[] = [];
    if (selCat) {
      const cat = elecCategories.find((c) => c.id === selCat);
      if (cat) pills.push({ key: "c", label: `Category: ${cat.name}` });
    }
    const qVal = getParam("q");
    if (qVal) {
      pills.push({ key: "q", label: `Search: "${qVal}"` });
    }
    activeDefs.forEach((f) => {
      const val = getParam(f.key)!;
      const opt = f.options(contextualForOptions.length > 0 ? contextualForOptions : allElec).find((o) => o.value === val);
      pills.push({ key: f.key, label: `${f.label}: ${opt?.label ?? val}` });
    });
    return pills;
  }, [selCat, elecCategories, getParam, activeDefs, contextualForOptions, allElec]);

  const brands = brandsInDepartment("electronics").slice(0, 8);

  const openToolModal = (title: string) => {
    const rep = allElec[0] || getProductById("p-elec-001") || null;
    setSelectedProductForModal(rep);
    if (title === "Right device for you") setElecModal("suitability");
    else if (title === "Compatibility check") setElecModal("compatibility");
    else if (title === "Will it fit?") setElecModal("homeFit");
    else if (title === "Digital warranty") setElecModal("warranty");
    else if (title === "Repair and refurbished") setElecModal("repair");
  };

  const elecSidebarGroups: FacetGroup[] = useMemo(() => {
    const ps = contextualForOptions.length > 0 ? contextualForOptions : allElec;
    return ELEC_FILTERS.filter((f) => f.key !== "brand").map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options(ps),
      activeValue: getParam(f.key) ?? undefined,
      onSelect: (val) => setParam(f.key, val ?? null),
    }));
  }, [contextualForOptions, allElec, getParam, setParam]);

  return (
    <DomainStoreLayout
      domain="electronics"
      totalCount={allElec.length}
      heroSlot={
        <DomainCompactHeaderBanner
          domain="electronics"
          deliveryNote={`Free install · ${city.name}`}
          searchPlaceholder="Filter 4K TV, laptop, earbuds, fridge..."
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
                  setSelectedProductForModal(allElec[0] ?? null);
                  setElecModal("compare");
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] hover:bg-[#fbbf24] px-3 py-2 text-xs font-black text-[#1E293B] transition cursor-pointer shadow-xs"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Compare Models</span>
              </button>
              <Link
                href={page.sidePanel.cta.href}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 px-3 py-2 text-xs font-bold text-white transition"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#0EA5E9]" />
                <span>Trade-In</span>
              </Link>
            </>
          }
        />
      }
      aislesSlot={
        <DomainAisleNavigator
          domain="electronics"
          categories={elecCategories}
          products={allElec}
          selectedCategoryId={selCat}
          onSelectCategory={(id) => setParam("c", id)}
          countsByCategory={countsByCategory}
          scrollToCatalogOnSelect
        />
      }
      sidebarSlot={
        <DomainFacetSidebar
          domain="electronics"
          groups={elecSidebarGroups}
          activeCount={activePills.length}
          onClearAll={clearAllParams}
          totalMatching={filteredProducts.length}
          totalCatalog={allElec.length}
          unitLabel="devices"
          featureCard={{
            badge: "Device Trade-In",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      catalogSlot={
        <div id="electronics-catalog" className="flex flex-col gap-3">
          <div className="sticky top-[calc(var(--header-h)+8px)] z-20 flex flex-wrap items-center justify-between gap-2 py-2 px-3.5 rounded-xl border border-[#ADC9EB] bg-[#E3EEFB]/95 backdrop-blur-md shadow-2xs">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
              <button
                type="button"
                onClick={() => setIsFilterOpen(true)}
                className={cn(
                  "lg:hidden inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold border transition cursor-pointer",
                  activeDefs.length > 0
                    ? "bg-[#1D4E89] text-white border-[#1D4E89]"
                    : "bg-[#F6FAFF] text-[#0F1E36] border-[#ADC9EB] hover:border-[#1D4E89]/50"
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>All Filters</span>
                {activeDefs.length > 0 && (
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-[#F59E0B] text-[10px] font-black text-[#1E293B]">
                    {activeDefs.length}
                  </span>
                )}
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setParam("installation", getParam("installation") === "free" ? null : "free")}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold border transition cursor-pointer",
                    getParam("installation") === "free"
                      ? "bg-[#1D4E89] text-white border-[#1D4E89]"
                      : "bg-[#F6FAFF] text-[#0F1E36] border-[#ADC9EB] hover:border-[#1D4E89]/50"
                  )}
                >
                  <Wrench
                    className={cn(
                      "w-3.5 h-3.5",
                      getParam("installation") === "free" ? "text-[#F59E0B]" : "text-[#0EA5E9]"
                    )}
                  />
                  <span>Free Install</span>
                </button>

                <button
                  type="button"
                  onClick={() => setParam("exchange", getParam("exchange") === "eligible" ? null : "eligible")}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold border transition cursor-pointer",
                    getParam("exchange") === "eligible"
                      ? "bg-[#1D4E89] text-white border-[#1D4E89]"
                      : "bg-[#F6FAFF] text-[#0F1E36] border-[#ADC9EB] hover:border-[#1D4E89]/50"
                  )}
                >
                  <span>Exchangeable</span>
                </button>

                <button
                  type="button"
                  onClick={() => setParam("refurbished", getParam("refurbished") === "refurb" ? null : "refurb")}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold border transition cursor-pointer",
                    getParam("refurbished") === "refurb"
                      ? "bg-[#1D4E89] text-white border-[#1D4E89]"
                      : "bg-[#F6FAFF] text-[#0F1E36] border-[#ADC9EB] hover:border-[#1D4E89]/50"
                  )}
                >
                  <span>Certified Refurbished</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <span className="text-xs font-bold text-[#1D4E89] hidden sm:inline whitespace-nowrap">
                Showing {filteredProducts.length} of {allElec.length} devices
              </span>
              <label className="relative shrink-0">
                <span className="sr-only">Sort by</span>
                <select
                  value={sortParam}
                  onChange={(e) => setParam("sort", e.target.value === "featured" ? null : e.target.value)}
                  className="h-8 appearance-none rounded-lg border border-[#ADC9EB] bg-[#F6FAFF] pl-2.5 pr-7 text-xs font-bold text-[#0F1E36] outline-none cursor-pointer"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#1D4E89]" />
              </label>
            </div>
          </div>

          <DomainActiveFilterPills
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
            pillClassName="bg-[#EDF4FD] text-[#1D4E89] border-[#ADC9EB]"
          />

          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={<SearchX className="h-7 w-7" />}
              title={`No devices match these specs in ${city.name}`}
              action={
                <button className={btn("secondary")} onClick={clearAllParams}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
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
        </div>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="electronics"
          heading="Compatibility, Home-Fit & Warranty Tools"
          items={page.promiseStrip}
          highlights={[
            { icon: "ShieldCheck", title: "Serial Warranty", subtitle: "Digital vault invoice link" },
            { icon: "Wrench", title: "Free Pro Install", subtitle: "TV & large appliances" },
            { icon: "RefreshCw", title: "Trade-In & Fit", subtitle: "Home-fit & old device swap" },
          ]}
          infoNote={page.infoBar}
          onItemClick={openToolModal}
          sideCard={{
            badge: "Device Trade-In",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      brandsSlot={
        <DomainBrandsBar
          domain="electronics"
          title="Brands"
          exploreHref="/search?department=electronics"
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
        </>
      }
    />
  );
}

