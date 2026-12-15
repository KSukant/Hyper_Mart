"use client";

import React from "react";
import { motion } from "framer-motion";
import { Check, LayoutGrid } from "lucide-react";
import type { Category, Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS, type DomainPaletteSpec } from "@/lib/domainThemes";
import { topCategoryOf } from "@/lib/catalog";
import { scrollToSectionId } from "@/lib/scroll";
import { ProductArt } from "@/components/product/ProductArt";
import { cn } from "@/lib/cn";

export type AisleVariant = "tabs" | "tiles" | "segments" | "bubbles";

export interface DomainAisleNavigatorProps {
  domain: Department;
  variant: AisleVariant;
  categories: Category[];
  products: Product[];
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  countsByCategory: Record<string, number>;
  scrollToCatalogOnSelect?: boolean;
  className?: string;
}

interface AisleItem {
  id: string | null;
  name: string;
  count: number;
  sample?: Product;
  active: boolean;
  hasChildren: boolean;
}

/**
 * Category navigation for a department front page. Each department uses a
 * different variant; all variants share selection behaviour: picking the
 * active category again clears it back to "All".
 */
export function DomainAisleNavigator({
  domain,
  variant,
  categories,
  products,
  selectedCategoryId,
  onSelectCategory,
  countsByCategory,
  scrollToCatalogOnSelect = false,
  className,
}: DomainAisleNavigatorProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  const topCategories = categories
    .filter((c) => c.parentId === null)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((c) => (countsByCategory[c.id] ?? 0) > 0 || selectedCategoryId === c.id);

  const selectedObj = selectedCategoryId ? categories.find((c) => c.id === selectedCategoryId) : undefined;
  const activeTopId = selectedObj ? selectedObj.parentId ?? selectedObj.id : null;

  const subcategories = activeTopId
    ? categories.filter((c) => c.parentId === activeTopId).sort((a, b) => a.sortOrder - b.sortOrder)
    : [];

  const items: AisleItem[] = [
    {
      id: null,
      name: "All",
      count: products.length,
      sample: undefined,
      active: selectedCategoryId === null,
      hasChildren: false,
    },
    ...topCategories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      count: countsByCategory[cat.id] ?? 0,
      sample: products.find((p) => topCategoryOf(p)?.id === cat.id),
      active: activeTopId === cat.id,
      hasChildren: categories.some((c) => c.parentId === cat.id),
    })),
  ];

  const pick = (item: AisleItem) => {
    // Picking the category that is exactly selected clears it; picking a
    // parent while one of its children is selected selects the parent.
    const next = item.id !== null && selectedCategoryId === item.id ? null : item.id;
    onSelectCategory(next);
    if (scrollToCatalogOnSelect && next !== null && !item.hasChildren) scrollToSectionId("catalog");
  };

  const pickSub = (id: string) => {
    onSelectCategory(selectedCategoryId === id ? activeTopId : id);
    if (scrollToCatalogOnSelect) scrollToSectionId("catalog");
  };

  const subRow =
    subcategories.length > 0 && activeTopId ? (
      <SubAisleRow
        palette={palette}
        parentId={activeTopId}
        parentCount={countsByCategory[activeTopId] ?? 0}
        subcategories={subcategories}
        countsByCategory={countsByCategory}
        selectedCategoryId={selectedCategoryId}
        onSelectParent={() => onSelectCategory(activeTopId)}
        onSelectSub={pickSub}
        centered={variant === "bubbles"}
      />
    ) : null;

  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-2.5", className)}>
      {variant === "tabs" && <TabsRow domain={domain} palette={palette} items={items} onPick={pick} />}
      {variant === "tiles" && <TilesRow palette={palette} items={items} onPick={pick} />}
      {variant === "segments" && <SegmentsRow domain={domain} palette={palette} items={items} onPick={pick} />}
      {variant === "bubbles" && <BubblesRow palette={palette} items={items} onPick={pick} />}
      {subRow}
    </div>
  );
}

interface RowProps {
  palette: DomainPaletteSpec;
  items: AisleItem[];
  onPick: (item: AisleItem) => void;
}

/* Food: text tabs with counts and an animated underline. */
function TabsRow({ domain, palette, items, onPick }: RowProps & { domain: Department }) {
  return (
    <div role="tablist" aria-label="Aisles" className="no-scrollbar flex items-stretch gap-1 overflow-x-auto">
      {items.map((item) => (
        <button
          key={item.id ?? "all"}
          type="button"
          role="tab"
          aria-selected={item.active}
          onClick={() => onPick(item)}
          className={cn(
            "relative inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap px-3 text-sm transition",
            item.active ? "font-extrabold" : "font-semibold text-neutral-600 hover:text-neutral-900"
          )}
          style={item.active ? { color: palette.primary } : undefined}
        >
          <span>{item.id === null ? "All aisles" : item.name}</span>
          <span
            className="rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none"
            style={
              item.active
                ? { backgroundColor: palette.tertiary, color: palette.tertiaryText }
                : { backgroundColor: palette.primaryTint, color: palette.primary }
            }
          >
            {item.count}
          </span>
          {item.active && (
            <motion.span
              layoutId={`aisle-underline-${domain}`}
              className="absolute inset-x-2 bottom-0 h-[3px] rounded-full"
              style={{ backgroundColor: palette.primary }}
              transition={{ type: "spring", stiffness: 500, damping: 40 }}
            />
          )}
        </button>
      ))}
    </div>
  );
}

/* Fashion: photo tiles with the name over the image. */
function TilesRow({ palette, items, onPick }: RowProps) {
  return (
    <div className="no-scrollbar -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1">
      {items.map((item) => (
        <button
          key={item.id ?? "all"}
          type="button"
          aria-pressed={item.active}
          onClick={() => onPick(item)}
          className={cn(
            "group relative aspect-[4/5] w-[124px] shrink-0 cursor-pointer snap-start overflow-hidden rounded-2xl text-left transition sm:w-[152px] lg:w-[168px]",
            item.active ? "ring-[3px] ring-offset-2" : "hover:-translate-y-0.5"
          )}
          style={
            {
              backgroundColor: palette.mediaBg,
              "--tw-ring-color": palette.tertiary,
              "--tw-ring-offset-color": palette.softBg,
            } as React.CSSProperties
          }
        >
          {item.sample ? (
            <ProductArt
              product={item.sample}
              fit="cover"
              className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-105"
            />
          ) : (
            <span
              className="absolute inset-0 grid place-items-center"
              style={{ background: `linear-gradient(160deg, ${palette.secondary} 0%, ${palette.primary} 100%)`, color: palette.tertiary }}
            >
              <LayoutGrid className="h-8 w-8" />
            </span>
          )}
          <span
            aria-hidden
            className="absolute inset-0"
            style={{ background: `linear-gradient(180deg, transparent 40%, ${palette.darkSurface}E6 100%)` }}
          />
          <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3 text-white">
            <span className="font-display text-sm font-black leading-tight">
              {item.id === null ? "All styles" : item.name}
            </span>
            <span className="text-[11px] font-semibold text-white/80">{item.count} styles</span>
          </span>
          {item.active && (
            <span
              className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full"
              style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
            >
              <Check className="h-3.5 w-3.5" />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/* Electronics: segmented control attached to the bottom edge of the masthead. */
function SegmentsRow({ domain, palette, items, onPick }: RowProps & { domain: Department }) {
  return (
    <div
      role="tablist"
      aria-label="Device categories"
      className="no-scrollbar flex w-full items-stretch gap-1 overflow-x-auto rounded-t-2xl border border-b-0 p-1.5"
      style={{ backgroundColor: palette.softBg, borderColor: palette.cardBorder }}
    >
      {items.map((item) => (
        <button
          key={item.id ?? "all"}
          type="button"
          role="tab"
          aria-selected={item.active}
          onClick={() => onPick(item)}
          className="relative inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition sm:text-sm"
          style={{ color: item.active ? "#FFFFFF" : palette.darkSurface }}
        >
          {item.active && (
            <motion.span
              layoutId={`aisle-segment-${domain}`}
              className="absolute inset-0 rounded-xl shadow-xs"
              style={{ backgroundColor: palette.primary }}
              transition={{ type: "spring", stiffness: 500, damping: 40 }}
            />
          )}
          <span className="relative">{item.id === null ? "All devices" : item.name}</span>
          <span
            className="relative font-mono text-[11px] font-semibold"
            style={{ color: item.active ? palette.tertiary : palette.primary }}
          >
            {item.count}
          </span>
        </button>
      ))}
    </div>
  );
}

/* Beauty: round image bubbles with the label underneath. */
function BubblesRow({ palette, items, onPick }: RowProps) {
  return (
    <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1">
      <div className="mx-auto flex w-max gap-3 sm:gap-5">
      {items.map((item) => (
        <button
          key={item.id ?? "all"}
          type="button"
          aria-pressed={item.active}
          onClick={() => onPick(item)}
          className="group flex w-[76px] shrink-0 cursor-pointer flex-col items-center gap-1.5 sm:w-[88px]"
        >
          <span
            className="relative grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 bg-white transition sm:h-[76px] sm:w-[76px]"
            style={{
              borderColor: item.active ? palette.primary : palette.cardBorder,
              boxShadow: item.active ? `0 0 0 3px ${palette.tertiary}` : undefined,
            }}
          >
            {item.id !== null && item.sample ? (
              <ProductArt
                product={item.sample}
                className="h-full w-full transition-transform duration-300 group-hover:scale-110"
              />
            ) : (
              <LayoutGrid className="h-6 w-6" style={{ color: palette.primary }} />
            )}
          </span>
          <span
            className="line-clamp-2 text-center text-xs leading-tight"
            style={{ color: item.active ? palette.primary : palette.darkSurface, fontWeight: item.active ? 800 : 600 }}
          >
            {item.id === null ? "All" : item.name}
          </span>
          <span className="text-[10px] font-semibold opacity-60" style={{ color: palette.darkSurface }}>
            {item.count}
          </span>
        </button>
      ))}
      </div>
    </div>
  );
}

function SubAisleRow({
  palette,
  parentId,
  parentCount,
  subcategories,
  countsByCategory,
  selectedCategoryId,
  onSelectParent,
  onSelectSub,
  centered,
}: {
  palette: DomainPaletteSpec;
  parentId: string;
  parentCount: number;
  subcategories: Category[];
  countsByCategory: Record<string, number>;
  selectedCategoryId: string | null;
  onSelectParent: () => void;
  onSelectSub: (id: string) => void;
  centered?: boolean;
}) {
  const chip = (active: boolean) =>
    active
      ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
      : { backgroundColor: "#FFFFFF", borderColor: palette.cardBorder, color: palette.darkSurface };

  return (
    <div className="no-scrollbar overflow-x-auto">
    <div className={cn("flex w-max items-center gap-1.5", centered && "mx-auto")}>
      <button
        type="button"
        onClick={onSelectParent}
        className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-bold transition"
        style={chip(selectedCategoryId === parentId)}
      >
        {selectedCategoryId === parentId && <Check className="h-3 w-3" />}
        All ({parentCount})
      </button>
      {subcategories.map((sub) => {
        const active = selectedCategoryId === sub.id;
        const count = countsByCategory[sub.id] ?? 0;
        return (
          <button
            key={sub.id}
            type="button"
            onClick={() => onSelectSub(sub.id)}
            className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-bold transition"
            style={chip(active)}
          >
            {active && <Check className="h-3 w-3" />}
            {sub.name}
            {count > 0 && <span className="text-[10px] opacity-75">({count})</span>}
          </button>
        );
      })}
    </div>
    </div>
  );
}
