"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight, Layers, Check } from "lucide-react";
import type { Category } from "@/types";
import { cn } from "@/lib/cn";

export interface DomainCategoryTheme {
  accentBg: string;
  accentText: string;
  subActiveBg: string;
  subActiveBorder: string;
  subActiveText: string;
  hoverBorder: string;
}

interface DomainCategoryExplorerProps {
  departmentName: string;
  categories: Category[];
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  countsByCategory: Record<string, number>;
  totalCount: number;
  theme?: DomainCategoryTheme;
  hideBreadcrumb?: boolean;
}

const DEFAULT_THEME: DomainCategoryTheme = {
  accentBg: "bg-[#0B5132] text-white",
  accentText: "text-[#0B5132]",
  subActiveBg: "bg-[#E4F3DC]",
  subActiveBorder: "border-[#0B5132]",
  subActiveText: "text-[#0B5132]",
  hoverBorder: "hover:border-[#0B5132]/50",
};

/**
 * Reusable 2-level category explorer for Fashion, Electronics, and Beauty storefronts.
 * Mirrors the Groceries CategoryExplorer breadcrumb + pill hierarchy with domain-specific accents.
 */
export function DomainCategoryExplorer({
  departmentName,
  categories,
  selectedCategoryId,
  onSelectCategory,
  countsByCategory,
  totalCount,
  theme = DEFAULT_THEME,
  hideBreadcrumb = false,
}: DomainCategoryExplorerProps) {
  const topCategories = categories.filter((c) => c.parentId === null);

  let activeTopId: string | null = null;
  if (selectedCategoryId) {
    const current = categories.find((c) => c.id === selectedCategoryId);
    if (current) {
      activeTopId = current.parentId ?? current.id;
    }
  }

  const subcategories = activeTopId
    ? categories.filter((c) => c.parentId === activeTopId)
    : [];

  const selectedObj = categories.find((c) => c.id === selectedCategoryId);

  return (
    <div className="w-full flex flex-col gap-3">
      {/* Breadcrumb Navigation (hidden when wrapped in unified DomainStoreLayout) */}
      {!hideBreadcrumb && (
        <nav className="flex items-center gap-1.5 text-xs text-[#64756A] font-medium" aria-label="Breadcrumb">
          <Link href="/shop" className="hover:text-ink hover:underline transition">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-neutral-300" />
          <Link href="/shop#departments" className="hover:text-ink hover:underline transition">
            Categories
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-neutral-300" />
          <button
            type="button"
            onClick={() => onSelectCategory(null)}
            className={cn(
              "transition font-semibold cursor-pointer",
              !selectedCategoryId ? `${theme.accentText} font-bold` : "text-[#64756A] hover:text-[#17251D]"
            )}
          >
            {departmentName}
          </button>
          {selectedObj && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-neutral-300" />
              <span className={cn("font-bold", theme.accentText)}>{selectedObj.name}</span>
            </>
          )}
        </nav>
      )}

      {/* Primary Top-Level Category Pills */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
        <button
          type="button"
          onClick={() => onSelectCategory(null)}
          className={cn(
            "rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center gap-1.5 border",
            selectedCategoryId === null
              ? `${theme.accentBg} border-transparent shadow-xs`
              : `bg-white text-[#17251D] border-neutral-200 ${theme.hoverBorder}`
          )}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>All {departmentName}</span>
          <span
            className={cn(
              "ml-1 text-[10px] px-1.5 py-0.5 rounded-full font-extrabold",
              selectedCategoryId === null ? "bg-white/20 text-white" : "bg-neutral-100 text-[#17251D]"
            )}
          >
            {totalCount}
          </span>
        </button>

        {topCategories.map((cat) => {
          const isSelected = activeTopId === cat.id;
          const count = countsByCategory[cat.id] ?? 0;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelectCategory(isSelected && selectedCategoryId === cat.id ? null : cat.id)}
              className={cn(
                "rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center gap-1.5 border",
                isSelected
                  ? `${theme.accentBg} border-transparent shadow-xs`
                  : `bg-white text-[#17251D] border-neutral-200 ${theme.hoverBorder}`
              )}
            >
              <span>{cat.name}</span>
              {count > 0 && (
                <span
                  className={cn(
                    "ml-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-extrabold",
                    isSelected ? "bg-white/20 text-white" : "bg-neutral-100 text-[#64756A]"
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Subcategories Bar (when top category has children) */}
      {subcategories.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white/80 border border-neutral-200/80 px-3.5 py-2.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#64756A] mr-1">
            Refine:
          </span>
          <button
            type="button"
            onClick={() => onSelectCategory(activeTopId)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs font-bold border transition cursor-pointer flex items-center gap-1",
              selectedCategoryId === activeTopId
                ? `${theme.subActiveBg} ${theme.subActiveBorder} ${theme.subActiveText}`
                : "bg-white border-neutral-200 text-[#64756A] hover:text-[#17251D]"
            )}
          >
            {selectedCategoryId === activeTopId && <Check className="w-3 h-3" />}
            All {topCategories.find((c) => c.id === activeTopId)?.name}
          </button>

          {subcategories.map((sub) => {
            const on = selectedCategoryId === sub.id;
            const count = countsByCategory[sub.id] ?? 0;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectCategory(on ? activeTopId : sub.id)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-bold border transition cursor-pointer flex items-center gap-1",
                  on
                    ? `${theme.subActiveBg} ${theme.subActiveBorder} ${theme.subActiveText}`
                    : "bg-white border-neutral-200 text-[#64756A] hover:text-[#17251D]"
                )}
              >
                {on && <Check className="w-3 h-3" />}
                <span>{sub.name}</span>
                {count > 0 && <span className="text-[10px] opacity-75">({count})</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

