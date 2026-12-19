import React from "react";
import { PackageSearch, RotateCcw } from "lucide-react";
import type { Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { RevealGrid } from "./RevealGrid";

interface DomainProductGridProps {
  domain: Department;
  products: Product[];
  emptyTitle: string;
  emptySubtitle: string;
  onResetFilters: () => void;
  renderCard: (product: Product, eager: boolean) => React.ReactNode;
}

/**
 * 5-column responsive product grid matching Food & Groceries, with themed empty state.
 */
export function DomainProductGrid({
  domain,
  products,
  emptyTitle,
  emptySubtitle,
  onResetFilters,
  renderCard,
}: DomainProductGridProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  if (products.length === 0) {
    return (
      <div
        className="flex flex-col items-center justify-center rounded-3xl border p-12 text-center my-6 bg-white/85"
        style={{ borderColor: palette.cardBorder }}
      >
        <span
          className="grid h-14 w-14 place-items-center rounded-2xl mb-3"
          style={{ backgroundColor: palette.primaryTint, color: palette.primary }}
        >
          <PackageSearch className="w-7 h-7 stroke-[2]" />
        </span>
        <h3 className="text-lg font-display font-extrabold" style={{ color: palette.darkSurface }}>
          {emptyTitle}
        </h3>
        <p className="text-xs sm:text-sm text-muted max-w-md mt-1 mb-4 font-medium">
          {emptySubtitle}
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="inline-flex items-center gap-1.5 rounded-xl text-white px-4 py-2 text-xs font-bold transition shadow-xs cursor-pointer"
          style={{ backgroundColor: palette.primary }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset All Filters</span>
        </button>
      </div>
    );
  }

  return (
    <RevealGrid columns={5} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3">
      {products.map((product, i) => (
        <React.Fragment key={product.id}>{renderCard(product, i < 4)}</React.Fragment>
      ))}
    </RevealGrid>
  );
}
