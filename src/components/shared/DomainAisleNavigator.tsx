"use client";

import React from "react";
import * as Icons from "lucide-react";
import { ArrowDown, Check, Layers, Sparkles } from "lucide-react";
import type { Category, Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { topCategoryOf } from "@/lib/catalog";
import { scrollToSectionId } from "@/lib/scroll";
import { ProductArt } from "@/components/product/ProductArt";
import { cn } from "@/lib/cn";

export interface DomainAisleNavigatorProps {
  domain: Department;
  title?: string;
  subtitle?: string;
  categories: Category[];
  products: Product[];
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  countsByCategory: Record<string, number>;
  scrollToCatalogOnSelect?: boolean;
  nounSingular?: string;
  nounPlural?: string;
}

const iconByName = (name?: string) =>
  (name && (Icons as unknown as Record<string, Icons.LucideIcon>)[name]) || Sparkles;

/**
 * Compact palette-driven aisle & subcategory switcher inside the Zone 2 Deck.
 * Eliminates repetitive domain title labels while keeping accurate item counts
 * and crisp Level-2 subcategory expansion.
 */
export function DomainAisleNavigator({
  domain,
  categories,
  products,
  selectedCategoryId,
  onSelectCategory,
  countsByCategory,
  scrollToCatalogOnSelect = false,
}: DomainAisleNavigatorProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  const topCategories = categories
    .filter((c) => c.parentId === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const visibleTopCategories = topCategories.filter(
    (c) => (countsByCategory[c.id] ?? 0) > 0 || selectedCategoryId === c.id
  );

  let activeTopId: string | null = null;
  if (selectedCategoryId) {
    const selectedObj = categories.find((c) => c.id === selectedCategoryId);
    if (selectedObj) {
      activeTopId = selectedObj.parentId ?? selectedObj.id;
    }
  }

  const subcategories = activeTopId
    ? categories
        .filter((c) => c.parentId === activeTopId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : [];

  const activeTopObj = topCategories.find((c) => c.id === activeTopId);

  const handleSelect = (id: string | null, hasChildren = false) => {
    onSelectCategory(id);
    if (scrollToCatalogOnSelect && !hasChildren && id !== null) {
      scrollToSectionId("catalog");
    }
  };

  return (
    <div className="w-full flex flex-col gap-2">
      {/* Row 1: Visual Aisle Pills */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
        <button
          type="button"
          onClick={() => onSelectCategory(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition cursor-pointer shrink-0 whitespace-nowrap",
            selectedCategoryId === null ? "shadow-xs" : "hover:shadow-2xs"
          )}
          style={
            selectedCategoryId === null
              ? {
                  backgroundColor: palette.primary,
                  borderColor: palette.primary,
                  color: "#FFFFFF",
                }
              : {
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                  color: "#1F2937",
                }
          }
        >
          <Layers className="w-3.5 h-3.5" />
          <span>All Aisles</span>
          <span
            className="rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none"
            style={
              selectedCategoryId === null
                ? { backgroundColor: palette.tertiary, color: palette.tertiaryText }
                : { backgroundColor: palette.primaryTint, color: palette.primary }
            }
          >
            {products.length}
          </span>
        </button>

        {visibleTopCategories.map((cat) => {
          const sample = products.find((p) => topCategoryOf(p)?.id === cat.id);
          const count = countsByCategory[cat.id] ?? 0;
          const isSelected = activeTopId === cat.id;
          const childCount = categories.filter((sub) => sub.parentId === cat.id).length;
          const CatIcon = iconByName(cat.icon);

          return (
            <button
              key={cat.id}
              type="button"
              onClick={() =>
                handleSelect(isSelected && selectedCategoryId === cat.id ? null : cat.id, childCount > 0)
              }
              className={cn(
                "group inline-flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left border transition-all duration-150 cursor-pointer shrink-0",
                isSelected ? "shadow-xs" : "hover:shadow-2xs"
              )}
              style={
                isSelected
                  ? {
                      backgroundColor: palette.primary,
                      borderColor: palette.primary,
                      color: "#FFFFFF",
                    }
                  : {
                      backgroundColor: palette.cardBg,
                      borderColor: palette.cardBorder,
                      color: "#1F2937",
                    }
              }
            >
              <span
                className="relative h-7 w-7 shrink-0 overflow-hidden rounded-lg border grid place-items-center"
                style={{
                  backgroundColor: isSelected ? "#FFFFFF" : palette.mediaBg,
                  borderColor: isSelected ? "transparent" : palette.cardBorder,
                }}
              >
                {sample ? (
                  <ProductArt product={sample} className="w-full h-full bg-white" />
                ) : (
                  <CatIcon className="w-3.5 h-3.5" style={{ color: palette.primary }} />
                )}
              </span>

              <span className="text-xs font-extrabold whitespace-nowrap">{cat.name}</span>

              <span
                className="rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none whitespace-nowrap"
                style={
                  isSelected
                    ? { backgroundColor: palette.tertiary, color: palette.tertiaryText }
                    : { backgroundColor: palette.primaryTint, color: palette.primary }
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Row 2: Level-2 Subcategories (only when active aisle has children) */}
      {subcategories.length > 0 && activeTopObj && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-1.5 border"
          style={{
            backgroundColor: palette.railBg,
            borderColor: palette.cardBorder,
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="text-[11px] font-extrabold uppercase tracking-wider mr-1 inline-flex items-center gap-1"
              style={{ color: palette.primary }}
            >
              <Layers className="w-3 h-3" />
              <span>{activeTopObj.name}:</span>
            </span>

            <button
              type="button"
              onClick={() => onSelectCategory(activeTopId)}
              className="rounded-lg px-2.5 py-1 text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1"
              style={
                selectedCategoryId === activeTopId
                  ? {
                      backgroundColor: palette.primary,
                      borderColor: palette.primary,
                      color: "#FFFFFF",
                    }
                  : {
                      backgroundColor: palette.cardBg,
                      borderColor: palette.cardBorder,
                      color: palette.primary,
                    }
              }
            >
              {selectedCategoryId === activeTopId && <Check className="w-3 h-3" />}
              <span>All ({countsByCategory[activeTopObj.id] ?? 0})</span>
            </button>

            {subcategories.map((sub) => {
              const isSubSelected = selectedCategoryId === sub.id;
              const subCount = countsByCategory[sub.id] ?? 0;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => onSelectCategory(isSubSelected ? activeTopId : sub.id)}
                  className="rounded-lg px-2.5 py-1 text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1"
                  style={
                    isSubSelected
                      ? {
                          backgroundColor: palette.primary,
                          borderColor: palette.primary,
                          color: "#FFFFFF",
                        }
                      : {
                          backgroundColor: palette.cardBg,
                          borderColor: palette.cardBorder,
                          color: "#1F2937",
                        }
                  }
                >
                  {isSubSelected && <Check className="w-3 h-3" />}
                  <span>{sub.name}</span>
                  {subCount > 0 && <span className="text-[10px] opacity-75">({subCount})</span>}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => scrollToSectionId("catalog")}
            className="inline-flex items-center gap-1 text-xs font-extrabold hover:underline cursor-pointer"
            style={{ color: palette.primary }}
          >
            <span>View items</span>
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
