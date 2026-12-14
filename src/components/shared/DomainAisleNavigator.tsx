"use client";

import React from "react";
import * as Icons from "lucide-react";
import { ArrowDown, Check, Layers, Sparkles } from "lucide-react";
import type { Category, Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { topCategoryOf } from "@/lib/catalog";
import { scrollToSectionId } from "@/lib/scroll";
import { motion } from "framer-motion";
import { ProductArt, getProductPhotoSrc } from "@/components/product/ProductArt";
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
  /** Visual style of the top-level row; each department uses a different one. */
  variant?: "tabs" | "tiles" | "segments" | "bubbles";
  nounSingular?: string;
  nounPlural?: string;
}

const iconByName = (name?: string) =>
  (name && (Icons as unknown as Record<string, Icons.LucideIcon>)[name]) || Sparkles;

/**
 * Category switcher with item counts and a Level-2 subcategory row.
 * `variant` picks the look: underline tabs (food), photo tiles (fashion),
 * attached segments on a dark masthead (electronics) or round bubbles (beauty).
 */
export function DomainAisleNavigator({
  domain,
  categories,
  products,
  selectedCategoryId,
  onSelectCategory,
  countsByCategory,
  scrollToCatalogOnSelect = false,
  variant = "tabs",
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

  const pickSample = (catId: string) =>
    products.find((p) => topCategoryOf(p)?.id === catId && getProductPhotoSrc(p));

  const items = visibleTopCategories.map((cat) => ({
    cat,
    sample: pickSample(cat.id),
    count: countsByCategory[cat.id] ?? 0,
    isSelected: activeTopId === cat.id,
    hasChildren: categories.some((sub) => sub.parentId === cat.id),
    Icon: iconByName(cat.icon),
  }));

  const toggle = (id: string, isSelected: boolean, hasChildren: boolean) =>
    handleSelect(isSelected && selectedCategoryId === id ? null : id, hasChildren);

  const allSelected = selectedCategoryId === null;
  const indicatorId = `aisle-indicator-${domain}`;

  return (
    <div className="w-full flex flex-col gap-2.5">
      {variant === "tabs" && (
        <div role="tablist" aria-label="Aisles" className="flex items-stretch gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            role="tab"
            aria-selected={allSelected}
            onClick={() => onSelectCategory(null)}
            className="relative inline-flex shrink-0 cursor-pointer items-center gap-2 px-3 pb-3 pt-2.5 text-sm font-extrabold transition-colors"
            style={{ color: allSelected ? palette.primary : "#3F4A43" }}
          >
            <Layers className="h-4 w-4" />
            <span>Everything</span>
            <span className="text-[11px] font-bold opacity-70">{products.length}</span>
            {allSelected && (
              <motion.span layoutId={indicatorId} className="absolute inset-x-2 bottom-0 h-[3px] rounded-full" style={{ backgroundColor: palette.primary }} />
            )}
          </button>
          {items.map(({ cat, sample, count, isSelected, hasChildren, Icon }) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => toggle(cat.id, isSelected, hasChildren)}
              className="group relative inline-flex shrink-0 cursor-pointer items-center gap-2 px-3 pb-3 pt-2.5 text-sm font-bold transition-colors"
              style={{ color: isSelected ? palette.primary : "#3F4A43" }}
            >
              <span className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/5 transition-transform duration-200 group-hover:scale-110">
                {sample ? <ProductArt product={sample} fit="cover" className="h-full w-full" /> : <Icon className="h-4 w-4" />}
              </span>
              <span className="whitespace-nowrap">{cat.name}</span>
              <span className="text-[11px] font-bold opacity-70">{count}</span>
              {isSelected && (
                <motion.span layoutId={indicatorId} className="absolute inset-x-2 bottom-0 h-[3px] rounded-full" style={{ backgroundColor: palette.primary }} />
              )}
            </button>
          ))}
        </div>
      )}

      {variant === "tiles" && (
        <div className="flex gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1 lg:grid lg:grid-cols-6 lg:overflow-visible">
          <button
            type="button"
            onClick={() => onSelectCategory(null)}
            aria-pressed={allSelected}
            className={cn(
              "group relative flex h-24 w-32 shrink-0 snap-start cursor-pointer flex-col justify-end overflow-hidden rounded-2xl p-3 text-left transition sm:h-28 lg:w-auto",
              allSelected ? "ring-2 ring-offset-2" : "hover:-translate-y-0.5"
            )}
            style={{ backgroundColor: palette.primary, ["--tw-ring-color" as string]: palette.tertiary }}
          >
            <Layers className="absolute right-3 top-3 h-5 w-5 text-white/60" />
            <span className="text-sm font-display font-black leading-tight text-white">All styles</span>
            <span className="text-[11px] font-bold" style={{ color: palette.tertiary }}>{products.length} pieces</span>
          </button>
          {items.map(({ cat, sample, count, isSelected, hasChildren }) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => toggle(cat.id, isSelected, hasChildren)}
              className={cn(
                "group relative flex h-24 w-32 shrink-0 snap-start cursor-pointer flex-col justify-end overflow-hidden rounded-2xl p-3 text-left transition sm:h-28 lg:w-auto",
                isSelected ? "ring-2 ring-offset-2" : "hover:-translate-y-0.5"
              )}
              style={{ backgroundColor: palette.mediaBg, ["--tw-ring-color" as string]: palette.tertiary }}
            >
              {sample && (
                <ProductArt product={sample} fit="cover" className="!absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-105" />
              )}
              <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
              <span className="relative text-sm font-display font-black leading-tight text-white">{cat.name}</span>
              <span className="relative text-[11px] font-bold text-white/80">{count} {count === 1 ? "piece" : "pieces"}</span>
              {isSelected && (
                <span className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full" style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}>
                  <Check className="h-3.5 w-3.5" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {variant === "segments" && (
        <div role="tablist" aria-label="Categories" className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {[{ id: null as string | null, name: "All devices", count: products.length, isSelected: allSelected, hasChildren: false, Icon: Layers }, ...items.map((it) => ({ id: it.cat.id as string | null, name: it.cat.name, count: it.count, isSelected: it.isSelected, hasChildren: it.hasChildren, Icon: it.Icon }))].map((seg) => (
            <button
              key={seg.id ?? "all"}
              type="button"
              role="tab"
              aria-selected={seg.isSelected}
              onClick={() => (seg.id === null ? onSelectCategory(null) : toggle(seg.id, seg.isSelected, seg.hasChildren))}
              className="relative inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-t-xl px-3.5 py-2.5 text-xs font-extrabold transition-colors"
              style={{ color: seg.isSelected ? palette.primary : "rgba(255,255,255,0.82)" }}
            >
              {seg.isSelected && (
                <motion.span layoutId={indicatorId} className="absolute inset-0 rounded-t-xl" style={{ backgroundColor: palette.softBg }} transition={{ type: "spring", stiffness: 420, damping: 36 }} />
              )}
              <seg.Icon className="relative h-4 w-4" />
              <span className="relative whitespace-nowrap">{seg.name}</span>
              <span
                className="relative rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none"
                style={seg.isSelected ? { backgroundColor: palette.tertiary, color: palette.tertiaryText } : { backgroundColor: "rgba(255,255,255,0.14)" }}
              >
                {seg.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {variant === "bubbles" && (
        <div className="flex justify-start gap-4 overflow-x-auto no-scrollbar px-1 pb-1 sm:justify-center sm:gap-6">
          <button type="button" onClick={() => onSelectCategory(null)} aria-pressed={allSelected} className="group flex w-[72px] shrink-0 cursor-pointer flex-col items-center gap-1.5">
            <span
              className="grid h-16 w-16 place-items-center rounded-full border-2 bg-white transition-transform duration-200 group-hover:-translate-y-0.5"
              style={{ borderColor: allSelected ? palette.primary : palette.cardBorder, color: palette.primary }}
            >
              <Sparkles className="h-6 w-6" />
            </span>
            <span className="text-[11px] font-extrabold" style={{ color: allSelected ? palette.primary : "#3D2733" }}>All</span>
          </button>
          {items.map(({ cat, sample, count, isSelected, hasChildren, Icon }) => (
            <button key={cat.id} type="button" aria-pressed={isSelected} onClick={() => toggle(cat.id, isSelected, hasChildren)} className="group flex w-[72px] shrink-0 cursor-pointer flex-col items-center gap-1.5">
              <span
                className="relative grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 bg-white p-0.5 transition-transform duration-200 group-hover:-translate-y-0.5"
                style={{ borderColor: isSelected ? palette.primary : palette.cardBorder }}
              >
                {sample ? <ProductArt product={sample} fit="cover" className="h-full w-full rounded-full" /> : <Icon className="h-6 w-6" style={{ color: palette.primary }} />}
              </span>
              <span className="text-center text-[11px] font-extrabold leading-tight" style={{ color: isSelected ? palette.primary : "#3D2733" }}>
                {cat.name}
              </span>
              <span className="-mt-1 text-[10px] font-bold text-neutral-500">{count}</span>
            </button>
          ))}
        </div>
      )}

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
