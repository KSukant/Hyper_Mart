"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Repeat } from "lucide-react";
import { useShopper, useNow } from "@/lib/hooks";
import {
  productsInCity,
  brandsInDepartment,
  brandName,
  getStock,
  countDepartmentCategories,
} from "@/lib/catalog";
import { categories, departmentPages } from "@/mocks";
import { getPrice } from "@/lib/pricing";
import type { Category } from "@/types";
import { DomainStoreLayout } from "@/components/shared/DomainStoreLayout";
import { DomainAisleNavigator } from "@/components/shared/DomainAisleNavigator";
import { DomainBrandsBar } from "@/components/shared/DomainBrandsBar";
import { DomainToolkitSection } from "@/components/shared/DomainToolkitSection";
import { DomainFacetSidebar, type FacetGroup } from "@/components/shared/DomainFacetSidebar";
import { scrollToSectionId } from "@/lib/scroll";
import { toast } from "@/components/ui/primitives";

import { FreshJourneyHero } from "./discovery/FreshJourneyHero";
import { GroceryFilterBar, type FilterState } from "./products/GroceryFilterBar";
import { ActiveFilterPills, type ActiveFilter } from "./products/ActiveFilterPills";
import { GroceryProductGrid } from "./products/GroceryProductGrid";

export function FreshJourneyView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { warehouseId, cityId, isMember } = useShopper();
  const now = useNow();

  const initialCategory = searchParams.get("c") || null;
  const initialSearch = searchParams.get("q") || "";
  const initialSort = searchParams.get("sort") || "featured";
  const initialGrade = searchParams.get("grade") || undefined;
  const initialStorage = searchParams.get("storage") || undefined;
  const initialDiet = searchParams.get("diet") || undefined;
  const initialStock = searchParams.get("stock") || undefined;
  const initialRipeness = searchParams.get("ripeness") || undefined;
  const initialAllergen = searchParams.get("allergen") || undefined;
  const initialBrand = searchParams.get("brand") || undefined;

  const [selectedCategory, setSelectedCategory] = useState<string | null>(initialCategory);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearch);
  const [sortOption, setSortOption] = useState<string>(initialSort);
  const [filters, setFilters] = useState<FilterState>({
    grade: initialGrade,
    storage: initialStorage,
    diet: initialDiet,
    stock: initialStock,
    ripeness: initialRipeness,
    allergen: initialAllergen,
    brand: initialBrand,
  });

  useEffect(() => {
    setSelectedCategory(searchParams.get("c") || null);
    setSearchQuery(searchParams.get("q") || "");
    setSortOption(searchParams.get("sort") || "featured");
    setFilters({
      grade: searchParams.get("grade") || undefined,
      storage: searchParams.get("storage") || undefined,
      diet: searchParams.get("diet") || undefined,
      stock: searchParams.get("stock") || undefined,
      ripeness: searchParams.get("ripeness") || undefined,
      allergen: searchParams.get("allergen") || undefined,
      brand: searchParams.get("brand") || undefined,
    });
  }, [searchParams]);

  const updateUrl = (
    newCategory: string | null,
    newSearch: string,
    newSort: string,
    newFilters: FilterState
  ) => {
    const params = new URLSearchParams();
    if (newCategory) params.set("c", newCategory);
    if (newSearch) params.set("q", newSearch);
    if (newSort && newSort !== "featured") params.set("sort", newSort);
    if (newFilters.grade) params.set("grade", newFilters.grade);
    if (newFilters.storage) params.set("storage", newFilters.storage);
    if (newFilters.diet) params.set("diet", newFilters.diet);
    if (newFilters.stock) params.set("stock", newFilters.stock);
    if (newFilters.ripeness) params.set("ripeness", newFilters.ripeness);
    if (newFilters.allergen) params.set("allergen", newFilters.allergen);
    if (newFilters.brand) params.set("brand", newFilters.brand);

    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  };

  const allFoodProducts = useMemo(
    () => productsInCity(warehouseId).filter((p) => p.department === "food"),
    [warehouseId]
  );

  const foodCategories = useMemo(
    () => (categories as Category[]).filter((c) => c.department === "food"),
    []
  );

  const countsByCategory = useMemo(
    () => countDepartmentCategories(allFoodProducts),
    [allFoodProducts]
  );

  const availableBrands = useMemo(
    () => brandsInDepartment("food").map((b) => b.name),
    []
  );

  const handleSelectCategory = (catId: string | null) => {
    setSelectedCategory(catId);
    updateUrl(catId, searchQuery, sortOption, filters);
  };

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    updateUrl(selectedCategory, query, sortOption, filters);
  };

  const handleChangeFilter = (key: keyof FilterState, value: string | undefined) => {
    const nextFilters = { ...filters, [key]: value };
    setFilters(nextFilters);
    updateUrl(selectedCategory, searchQuery, sortOption, nextFilters);
  };

  const handleChangeSort = (sort: string) => {
    setSortOption(sort);
    updateUrl(selectedCategory, searchQuery, sort, filters);
  };

  const handleResetFilters = () => {
    const emptyFilters: FilterState = {};
    setFilters(emptyFilters);
    setSearchQuery("");
    setSelectedCategory(null);
    setSortOption("featured");
    updateUrl(null, "", "featured", emptyFilters);
  };

  const filteredProducts = useMemo(() => {
    let result = [...allFoodProducts];

    if (selectedCategory) {
      if (selectedCategory === "food-fresh") {
        result = result.filter(
          (p) =>
            p.categoryId === "food-fresh" ||
            p.categoryId === "food-fresh-vegetables" ||
            p.categoryId === "food-fresh-fruits"
        );
      } else {
        result = result.filter((p) => p.categoryId === selectedCategory);
      }
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.tags.some((t) => t.toLowerCase().includes(q)) ||
          brandName(p).toLowerCase().includes(q)
      );
    }

    if (filters.grade) {
      result = result.filter((p) => {
        if (p.attrs.department !== "food") return false;
        return p.attrs.grades?.some((g) => g.grade === filters.grade);
      });
    }

    if (filters.storage) {
      result = result.filter((p) => {
        if (p.attrs.department !== "food") return false;
        return p.attrs.storage === filters.storage;
      });
    }

    if (filters.diet) {
      result = result.filter((p) => {
        if (p.attrs.department !== "food") return false;
        return filters.diet === "veg" ? p.attrs.vegMark === "veg" : p.attrs.vegMark === "egg";
      });
    }

    if (filters.ripeness) {
      result = result.filter((p) => {
        if (p.attrs.department !== "food") return false;
        return p.attrs.ripenessOptions?.includes(filters.ripeness as "raw");
      });
    }

    if (filters.allergen) {
      result = result.filter((p) => {
        if (p.attrs.department !== "food") return false;
        return (
          !p.attrs.allergens.includes(filters.allergen!) &&
          !p.attrs.allergens.includes("Not provided")
        );
      });
    }

    if (filters.brand) {
      result = result.filter((p) => brandName(p) === filters.brand);
    }

    if (filters.stock === "in") {
      result = result.filter((p) => {
        const s = getStock(p.id, warehouseId);
        return s.status === "in_stock" || s.status === "low";
      });
    }

    result.sort((a, b) => {
      const priceA = getPrice(a, cityId, isMember, now).finalPrice;
      const priceB = getPrice(b, cityId, isMember, now).finalPrice;

      if (sortOption === "price_asc") return priceA - priceB;
      if (sortOption === "price_desc") return priceB - priceA;
      if (sortOption === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
      if (sortOption === "discount") {
        const discA = a.mrp > priceA ? ((a.mrp - priceA) / a.mrp) * 100 : 0;
        const discB = b.mrp > priceB ? ((b.mrp - priceB) / b.mrp) * 100 : 0;
        return discB - discA;
      }
      return 0;
    });

    return result;
  }, [allFoodProducts, selectedCategory, searchQuery, filters, sortOption, cityId, warehouseId, isMember, now]);

  const activeFilterPills: ActiveFilter[] = useMemo(() => {
    const pills: ActiveFilter[] = [];
    if (filters.grade) {
      pills.push({ key: "grade", label: `Grade ${filters.grade}`, value: filters.grade });
    }
    if (filters.storage) {
      pills.push({
        key: "storage",
        label: filters.storage === "chilled" ? "Chilled (0°C–4°C)" : filters.storage,
        value: filters.storage,
      });
    }
    if (filters.diet) {
      pills.push({
        key: "diet",
        label: filters.diet === "veg" ? "100% Vegetarian" : "Contains Egg",
        value: filters.diet,
      });
    }
    if (filters.stock) {
      pills.push({ key: "stock", label: "In Stock Only", value: filters.stock });
    }
    if (filters.ripeness) {
      pills.push({
        key: "ripeness",
        label: `Ripeness: ${filters.ripeness.replace("_", " ")}`,
        value: filters.ripeness,
      });
    }
    if (filters.allergen) {
      pills.push({ key: "allergen", label: `Free from ${filters.allergen}`, value: filters.allergen });
    }
    if (filters.brand) {
      pills.push({ key: "brand", label: `Brand: ${filters.brand}`, value: filters.brand });
    }
    return pills;
  }, [filters]);

  const handleRemovePill = (key: string) => {
    handleChangeFilter(key as keyof FilterState, undefined);
  };

  const handlePromiseClick = (title: string) => {
    if (title === "Freshness grades") {
      handleChangeFilter("grade", filters.grade === "A" ? undefined : "A");
      scrollToSectionId("catalog");
    } else if (title === "Delivery slots") {
      handleChangeFilter("storage", filters.storage === "chilled" ? undefined : "chilled");
      scrollToSectionId("catalog");
    } else if (title === "Ingredients and allergens") {
      handleChangeFilter("diet", filters.diet === "veg" ? undefined : "veg");
      scrollToSectionId("catalog");
    } else if (title === "Substitution choice") {
      router.push("/account/subscriptions");
    } else {
      toast("Every packaged and fresh item lists batch best-before & depot grading.");
    }
  };

  const page = departmentPages.food;

  const sidebarGroups: FacetGroup[] = [
    {
      key: "grade",
      label: "Freshness Grade",
      options: [
        { value: "A", label: "Grade A" },
        { value: "B", label: "Grade B (-10%)" },
        { value: "C", label: "Grade C (-25%)" },
      ],
      activeValue: filters.grade,
      onSelect: (v) => handleChangeFilter("grade", v),
    },
    {
      key: "diet",
      label: "Dietary",
      options: [
        { value: "veg", label: "100% Veg" },
        { value: "egg", label: "Contains Egg" },
      ],
      activeValue: filters.diet,
      onSelect: (v) => handleChangeFilter("diet", v),
    },
    {
      key: "storage",
      label: "Cold Chain / Storage",
      options: [
        { value: "chilled", label: "Chilled (0°C–4°C)" },
        { value: "ambient", label: "Ambient" },
        { value: "frozen", label: "Frozen" },
      ],
      activeValue: filters.storage,
      onSelect: (v) => handleChangeFilter("storage", v),
    },
    {
      key: "ripeness",
      label: "Ripeness Stage",
      options: [
        { value: "raw", label: "Raw (At Home)" },
        { value: "ready_to_eat", label: "Ready to Eat" },
        { value: "very_ripe", label: "Very Ripe" },
      ],
      activeValue: filters.ripeness,
      onSelect: (v) => handleChangeFilter("ripeness", v),
    },
    {
      key: "allergen",
      label: "Free From Allergen",
      options: [
        { value: "Milk", label: "No Milk" },
        { value: "Gluten (wheat)", label: "Gluten Free" },
        { value: "Egg", label: "Egg Free" },
      ],
      activeValue: filters.allergen,
      onSelect: (v) => handleChangeFilter("allergen", v),
    },
    {
      key: "stock",
      label: "Availability",
      options: [{ value: "in", label: "In Stock Only" }],
      activeValue: filters.stock,
      onSelect: (v) => handleChangeFilter("stock", v),
    },
  ];

  const totalSidebarFilters = activeFilterPills.length + (selectedCategory ? 1 : 0) + (searchQuery ? 1 : 0);

  return (
    <DomainStoreLayout
      domain="food"
      totalCount={allFoodProducts.length}
      heroSlot={
        <FreshJourneyHero
          searchQuery={searchQuery}
          onSearch={(q) => {
            handleSearch(q);
            scrollToSectionId("catalog");
          }}
          onSelectCategory={(catId) => {
            handleSelectCategory(catId);
            scrollToSectionId("catalog");
          }}
        />
      }
      aislesSlot={
        <DomainAisleNavigator
          domain="food"
          categories={foodCategories}
          products={allFoodProducts}
          selectedCategoryId={selectedCategory}
          onSelectCategory={handleSelectCategory}
          countsByCategory={countsByCategory}
          scrollToCatalogOnSelect
        />
      }
      sidebarSlot={
        <DomainFacetSidebar
          domain="food"
          groups={sidebarGroups}
          activeCount={totalSidebarFilters}
          onClearAll={handleResetFilters}
          totalMatching={filteredProducts.length}
          totalCatalog={allFoodProducts.length}
          unitLabel="items"
          featureCard={{
            badge: "Auto-Delivery Schedule",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      catalogSlot={
        <>
          <GroceryFilterBar
            filters={filters}
            onChangeFilter={handleChangeFilter}
            sort={sortOption}
            onChangeSort={handleChangeSort}
            totalProducts={filteredProducts.length}
            allProductsCount={allFoodProducts.length}
            availableBrands={availableBrands}
          />

          <ActiveFilterPills
            activeFilters={activeFilterPills}
            onRemove={handleRemovePill}
            onClearAll={handleResetFilters}
          />

          <GroceryProductGrid products={filteredProducts} onResetFilters={handleResetFilters} />
        </>
      }
      toolsSlot={
        <DomainToolkitSection
          domain="food"
          heading="Freshness & Cold-Chain Guarantees"
          items={page.promiseStrip}
          highlights={[
            { icon: "ShieldCheck", title: "100% Graded", subtitle: "Choose Grade A, B, or C" },
            { icon: "Snowflake", title: "Cold-Chain Verified", subtitle: "Chilled transit 0°C–4°C" },
            { icon: "Scale", title: "Exact Weight Billing", subtitle: "Difference refunded instant" },
          ]}
          infoNote={page.infoBar}
          onItemClick={handlePromiseClick}
          sideCard={{
            badge: "Auto-Delivery Schedule",
            title: page.sidePanel.title,
            text: page.sidePanel.text,
            ctaLabel: page.sidePanel.cta.label,
            ctaHref: page.sidePanel.cta.href,
          }}
        />
      }
      brandsSlot={
        <DomainBrandsBar
          domain="food"
          title="Brands"
          exploreHref="/search?department=food"
          brands={availableBrands}
          selectedBrand={filters.brand}
          onSelectBrand={(b) => handleChangeFilter("brand", b)}
        />
      }
    />
  );
}
