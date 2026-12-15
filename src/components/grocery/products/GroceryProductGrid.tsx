"use client";

import React from "react";
import { PackageSearch, RotateCcw } from "lucide-react";
import type { Product } from "@/types";
import { GroceryProductCard } from "./GroceryProductCard";
import { RevealGrid } from "@/components/shared/RevealGrid";

interface GroceryProductGridProps {
  products: Product[];
  onResetFilters: () => void;
}

export function GroceryProductGrid({
  products,
  onResetFilters,
}: GroceryProductGridProps) {

  if (products.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-3xl bg-[#FFF9EB] border border-[#F4E3B5] p-12 text-center my-6">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#E4F3DC] text-[#0B5132] mb-3">
          <PackageSearch className="w-7 h-7 stroke-[2]" />
        </span>
        <h3 className="text-lg font-display font-extrabold text-[#0B5132]">
          No matching fresh products found
        </h3>
        <p className="text-xs sm:text-sm text-[#64756A] max-w-md mt-1 mb-4 font-medium">
          Try relaxing your filters (e.g. choose Grade A or B, clear dietary or allergen restrictions) or explore all aisles.
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5132] hover:bg-[#083D25] text-white px-4 py-2 text-xs font-bold transition shadow-xs cursor-pointer"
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
        <GroceryProductCard key={product.id} product={product} eager={i < 4} />
      ))}
    </RevealGrid>
  );
}

