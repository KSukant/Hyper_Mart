import React, { useMemo, useState, useEffect } from "react";
import { Sliders } from "lucide-react";
import type { Category, Product } from "@/types";
import { useNow, useShopper } from "@/lib/hooks";
import {
  productsInCity,
  topCategoryOf,
  brandName,
  getStock,
  getProductById,
  countDepartmentCategories,
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { FilterSheet, SortSheet } from "@/components/product/FilterSheet";
import { DomainActiveFilterPills } from "@/components/shared/DomainActiveFilterPills";
import { DomainStoreLayout } from "@/components/shared/DomainStoreLayout";
import { DomainAisleStrip } from "@/components/shared/DomainAisleStrip";
import { DomainFilterBar, type DomainQuickChip } from "@/components/shared/DomainFilterBar";
import { DomainProductGrid } from "@/components/shared/DomainProductGrid";
import { DomainToolkitSection } from "@/components/shared/DomainToolkitSection";
import { DomainHeroMasthead } from "@/components/shared/DomainMastheads";
import { scrollToSectionId } from "@/lib/scroll";
import { useDomainParams } from "@/lib/useDomainParams";
import { ElectronicsProductCard } from "./ElectronicsProductCard";
import {
  evaluateElectronicsFitApi,
  useMeProfileStore,
  type ElectronicsFitItem,
} from "@/lib/api/batch4";
import { useAuth } from "@/store";
import { SuitabilityModal } from "@/components/pdp/modals/lazy";
import { CompatibilityModal } from "@/components/pdp/modals/lazy";
import { HomeFitModal } from "@/components/pdp/modals/lazy";
import { WarrantyModal } from "@/components/pdp/modals/lazy";
import { RepairAndExchangeModal } from "@/components/pdp/modals/lazy";
import { DeviceExchangePrepModal } from "@/components/pdp/modals/lazy";
import { CompareDevicesModal } from "@/components/pdp/modals/lazy";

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
  { value: "best_for_me", label: "Best for me" },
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
  const { warehouseId, cityId, isMember, city } = useShopper();
  const now = useNow();
  const customer = useAuth((s) => s.customer);
  const profile = useMeProfileStore((s) => s.profile);
  const fetchProfile = useMeProfileStore((s) => s.fetchProfile);
  const deviceUses = profile?.device_use?.uses ?? [];
  const [fitMap, setFitMap] = useState<Record<string, ElectronicsFitItem>>({});

  useEffect(() => {
    if (customer && !profile) void fetchProfile();
  }, [customer, profile, fetchProfile]);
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
      if (sortParam === "best_for_me") {
        return (fitMap[b.slug]?.score ?? 0) - (fitMap[a.slug]?.score ?? 0);
      }
      if (sortParam === "price_asc") return pA.finalPrice - pB.finalPrice;
      if (sortParam === "price_desc") return pB.finalPrice - pA.finalPrice;
      if (sortParam === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
      if (sortParam === "discount") return pB.discountPct - pA.discountPct;
      return 0;
    });
  }, [allElec, selCat, getParam, activeDefs, warehouseId, cityId, isMember, now, sortParam, fitMap]);

  useEffect(() => {
    if (deviceUses.length === 0 || allElec.length === 0) return;
    let alive = true;
    void evaluateElectronicsFitApi(
      allElec.map((p) => p.slug),
      deviceUses
    ).then((res) => {
      if (!alive || !res.ok) return;
      const next: Record<string, ElectronicsFitItem> = {};
      for (const item of res.data.items) next[item.slug] = item;
      setFitMap(next);
    });
    return () => {
      alive = false;
    };
  }, [allElec, deviceUses.join(",")]);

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


  const openToolModal = (title: string) => {
    const rep = allElec[0] || getProductById("p-elec-001") || null;
    setSelectedProductForModal(rep);
    if (title === "Right device for you") setElecModal("suitability");
    else if (title === "Compatibility check") setElecModal("compatibility");
    else if (title === "Will it fit?") setElecModal("homeFit");
    else if (title === "Digital warranty") setElecModal("warranty");
    else if (title === "Repair and refurbished") setElecModal("repair");
  };

  const palette = DOMAIN_COLOR_SETS.electronics;
  const tradeInCard = {
    badge: "Device Trade-In",
    title: page.sidePanel.title,
    text: page.sidePanel.text,
    ctaLabel: page.sidePanel.cta.label,
    ctaHref: page.sidePanel.cta.href,
  };
  const ELEC_QUICK_CHIPS: readonly DomainQuickChip[] = [
    { key: "installation", value: "free", label: "Free Install" },
    { key: "exchange", value: "eligible", label: "Exchangeable" },
    { key: "refurbished", value: "refurb", label: "Certified Refurbished" },
  ];

  return (
    <DomainStoreLayout
      domain="electronics"
      heroSlot={
        <DomainHeroMasthead
          domain="electronics"
          deliveryNote={`Free install · ${city.name}`}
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
            placeholder: "Search 4K TV, laptop, earbuds, fridge...",
            suggestions: SUGGESTED_SEARCHES,
            onSuggestionPick: (term) => {
              setParam("q", term);
              scrollToSectionId("catalog");
            },
          }}
          actionSlot={
            <button
              type="button"
              onClick={() => {
                setSelectedProductForModal(allElec[0] ?? null);
                setElecModal("compare");
              }}
              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 text-xs font-black transition hover:opacity-90"
              style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
            >
              <Sliders className="h-3.5 w-3.5" />
              Compare models
            </button>
          }
        />
      }
      aislesSlot={
        <DomainAisleStrip
          domain="electronics"
          categories={elecCategories}
          products={allElec}
          selectedCategoryId={selCat}
          onSelectCategory={(id) => setParam("c", id)}
          countsByCategory={countsByCategory}
        />
      }
      catalogSlot={
        <>
          <DomainFilterBar
            domain="electronics"
            activeCount={activeDefs.length}
            onOpenAllFilters={() => setIsFilterOpen(true)}
            quickChips={ELEC_QUICK_CHIPS}
            isChipActive={(chip) => getParam(chip.key) === chip.value}
            onToggleChip={(chip) => setParam(chip.key, getParam(chip.key) === chip.value ? null : chip.value)}
            filteredCount={filteredProducts.length}
            totalCount={allElec.length}
            itemLabel="devices"
            sort={sortParam}
            sortOptions={SORT_OPTIONS}
            onChangeSort={(val) => setParam("sort", val === "featured" ? null : val)}
          />

          <DomainActiveFilterPills
            domain="electronics"
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
          />

          <DomainProductGrid
            domain="electronics"
            products={filteredProducts}
            emptyTitle={`No devices match these specs in ${city.name}`}
            emptySubtitle="Try clearing a brand, price, or warranty filter, or explore all electronics aisles."
            onResetFilters={clearAllParams}
            renderCard={(p) => (
              <ElectronicsProductCard
                product={p}
                fitVerdict={fitMap[p.slug]?.verdict}
                onCompare={(prod) => {
                  setSelectedProductForModal(prod);
                  setElecModal("compare");
                }}
              />
            )}
          />
        </>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="electronics"
          variant="checklist"
          heading="Warranty, compatibility & installation"
          items={page.promiseStrip}
          infoNote={page.infoBar}
          onItemClick={openToolModal}
          sideCard={tradeInCard}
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

