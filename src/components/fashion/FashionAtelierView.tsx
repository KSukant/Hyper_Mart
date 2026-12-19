import React, { useMemo, useState, useEffect } from "react";
import type { Category, Product } from "@/types";
import { useNow, useShopper } from "@/lib/hooks";
import {
  productsInCity,
  topCategoryOf,
  brandName,
  getStock,
  countDepartmentCategories,
} from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";
import { categories, departmentPages } from "@/mocks";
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
import { FashionProductCard } from "./FashionProductCard";
import { FashionFeatureModal, type FashionFeatureType } from "./FashionFeatureModal";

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

  const FASHION_QUICK_CHIPS: readonly DomainQuickChip[] = [
    { key: "gender", value: "women", label: "Women" },
    { key: "gender", value: "men", label: "Men" },
    { key: "gender", value: "kids", label: "Kids" },
    { key: "rentable", value: "1", label: "Occasion Rental" },
  ];

  const allSheetKeys = filterGroups.map((g) => g.key);

  return (
    <DomainStoreLayout
      domain="fashion"
      heroSlot={
        <DomainHeroMasthead
          domain="fashion"
          deliveryNote={`2–3 days · ${city.name}`}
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
        <DomainAisleStrip
          domain="fashion"
          categories={fashionCategories}
          products={allFashion}
          selectedCategoryId={selCat}
          onSelectCategory={(id) => setParam("c", id)}
          countsByCategory={countsByCategory}
        />
      }
      catalogSlot={
        <>
          <DomainFilterBar
            domain="fashion"
            activeCount={activeDefs.length}
            onOpenAllFilters={() => setIsFilterOpen(true)}
            quickChips={FASHION_QUICK_CHIPS}
            isChipActive={(chip) => getParam(chip.key) === chip.value}
            onToggleChip={(chip) => setParam(chip.key, getParam(chip.key) === chip.value ? null : chip.value)}
            filteredCount={filteredProducts.length}
            totalCount={allFashion.length}
            itemLabel="styles"
            sort={sortParam}
            sortOptions={SORT_OPTIONS}
            onChangeSort={(val) => setParam("sort", val === "featured" ? null : val)}
          />

          <DomainActiveFilterPills
            domain="fashion"
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
          />

          <DomainProductGrid
            domain="fashion"
            products={filteredProducts}
            emptyTitle={`No styles match these filters in ${city.name}`}
            emptySubtitle="Try clearing a size, colour, or fabric filter, or explore all fashion aisles."
            onResetFilters={clearAllParams}
            renderCard={(p) => <FashionProductCard product={p} />}
          />
        </>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="fashion"
          variant="fitting"
          heading="Fit, fabric & true colour"
          items={page.promiseStrip}
          infoNote={page.infoBar}
          onItemClick={handlePromiseClick}
          sideCard={{
            badge: "Occasion Rental",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      modalsSlot={
        <>
          <FilterSheet
            open={isFilterOpen}
            onClose={() => setIsFilterOpen(false)}
            groups={filterGroups}
            activeFilters={activeFiltersMap}
            onApply={(newFilters) => applyFilterMap(allSheetKeys, newFilters)}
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
