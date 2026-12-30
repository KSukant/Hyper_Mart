import React, { useMemo, useState, useEffect } from "react";
import { useNavigate } from "react-router";
import type { Category, Product } from "@/types";
import { useNow, useShopper } from "@/lib/hooks";
import { fetchProductDetailApi } from "@/lib/api/catalogue";
import { addCartItemApi } from "@/lib/api/cart";
import { useCart } from "@/store";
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
import { BeautyProductCard } from "./BeautyProductCard";
import { BeautyTrustModal } from "@/components/pdp/modals/lazy";
import { IngredientsAndSafetyModal } from "@/components/pdp/modals/lazy";
import { ShadeAndSuitabilityModal } from "@/components/pdp/modals/lazy";
import { SampleOrFullSizeModal } from "@/components/pdp/modals/lazy";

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
  const { warehouseId, cityId, isMember, city } = useShopper();
  const now = useNow();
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

  const navigate = useNavigate();
  const [tileProductSlug, setTileProductSlug] = useState<string | null>(null);
  const repProduct = useMemo(() => {
    const picked = tileProductSlug
      ? allBeauty.find((p) => p.slug === tileProductSlug)
      : undefined;
    return picked || allBeauty[0] || getProductById("p-beau-001");
  }, [allBeauty, tileProductSlug]);

  useEffect(() => {
    if (beautyModal && repProduct?.slug) {
      void fetchProductDetailApi(repProduct.slug);
    }
  }, [beautyModal, repProduct?.slug]);

  const handlePromiseClick = (title: string) => {
    if (title === "Sourcing shown" || title === "Returnable if sealed") setBeautyModal("trust");
    else if (title === "Ingredients and allergens") setBeautyModal("ingredients");
    else if (title === "See the shade on you") setBeautyModal("shade");
    else if (title === "Try a mini first") setBeautyModal("sample");
  };

  const BEAUTY_QUICK_CHIPS: readonly DomainQuickChip[] = [
    { key: "shade", value: "y", label: "Has Shades" },
    { key: "sample", value: "y", label: "Mini Trials" },
    { key: "heat", value: "heat", label: "Cool Transport" },
  ];

  return (
    <DomainStoreLayout
      domain="beauty"
      heroSlot={
        <DomainHeroMasthead
          domain="beauty"
          deliveryNote={`1–2 days · ${city.name}`}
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
            placeholder: "Search lipstick, serum, sunscreen, minis...",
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
          domain="beauty"
          categories={beautyCategories}
          products={allBeauty}
          selectedCategoryId={selCat}
          onSelectCategory={(id) => setParam("c", id)}
          countsByCategory={countsByCategory}
        />
      }
      catalogSlot={
        <>
          <DomainFilterBar
            domain="beauty"
            activeCount={activeDefs.length}
            onOpenAllFilters={() => setIsFilterOpen(true)}
            quickChips={BEAUTY_QUICK_CHIPS}
            isChipActive={(chip) => getParam(chip.key) === chip.value}
            onToggleChip={(chip) => setParam(chip.key, getParam(chip.key) === chip.value ? null : chip.value)}
            filteredCount={filteredProducts.length}
            totalCount={allBeauty.length}
            itemLabel="formulas"
            sort={sortParam}
            sortOptions={SORT_OPTIONS}
            onChangeSort={(val) => setParam("sort", val === "featured" ? null : val)}
          />

          <DomainActiveFilterPills
            domain="beauty"
            pills={activePills}
            onRemove={(key) => setParam(key, null)}
            onClearAll={clearAllParams}
          />

          <DomainProductGrid
            domain="beauty"
            products={filteredProducts}
            emptyTitle={`No beauty products match these filters in ${city.name}`}
            emptySubtitle="Try clearing a skin type, shade, or brand filter, or explore all beauty aisles."
            onResetFilters={clearAllParams}
            renderCard={(p) => <BeautyProductCard product={p} />}
          />
        </>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="beauty"
          variant="rituals"
          heading="Shade, ingredient & sample rituals"
          items={page.promiseStrip}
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
              {beautyModal && allBeauty.length > 1 && (
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-2 rounded-full bg-white px-4 py-2 shadow-lg border border-line text-xs">
                  <span className="font-bold text-muted">Inspect product:</span>
                  <select
                    aria-label="Select beauty product to inspect"
                    value={repProduct.slug}
                    onChange={(e) => setTileProductSlug(e.target.value)}
                    className="rounded-lg border border-line bg-bg px-2 py-1 text-xs font-bold text-ink"
                  >
                    {allBeauty.slice(0, 20).map((bp) => (
                      <option key={bp.id} value={bp.slug}>
                        {bp.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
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
                onSelectShade={(shadeCode) => {
                  setBeautyModal(null);
                  navigate(`/product/${repProduct.slug}?shade=${encodeURIComponent(shadeCode)}`);
                }}
              />
              <SampleOrFullSizeModal
                open={beautyModal === "sample"}
                onClose={() => setBeautyModal(null)}
                product={repProduct}
                selection={{}}
                onSelectFormat={(_fmt, qty, skuCode) => {
                  if (skuCode) {
                    void addCartItemApi(skuCode, qty).then((r) => {
                      if (r.ok) useCart.setState({ items: r.data });
                    });
                  }
                  setBeautyModal(null);
                }}
              />
            </>
          )}
        </>
      }
    />
  );
}
