import React from "react";
import type { Category, Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { DomainAisleNavigator } from "./DomainAisleNavigator";

interface DomainAisleStripProps {
  domain: Department;
  categories: Category[];
  products: Product[];
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  countsByCategory: Record<string, number>;
}

/**
 * Full-width category tab strip matching the Food & Groceries aisle bar.
 */
export function DomainAisleStrip({
  domain,
  categories,
  products,
  selectedCategoryId,
  onSelectCategory,
  countsByCategory,
}: DomainAisleStripProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  return (
    <div
      className="border-b bg-white/85"
      style={{ borderColor: palette.cardBorder }}
    >
      <div className="mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8">
        <DomainAisleNavigator
          domain={domain}
          variant="tabs"
          categories={categories}
          products={products}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={onSelectCategory}
          countsByCategory={countsByCategory}
          scrollToCatalogOnSelect
          className="py-1"
        />
      </div>
    </div>
  );
}
