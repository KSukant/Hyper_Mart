import React from "react";
import { SlidersHorizontal, ChevronDown } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

export interface DomainQuickChip {
  key: string;
  value: string;
  label: string;
}

export interface DomainSortOption {
  value: string;
  label: string;
}

interface DomainFilterBarProps {
  domain: Department;
  activeCount: number;
  onOpenAllFilters: () => void;
  quickChips: readonly DomainQuickChip[];
  isChipActive: (chip: DomainQuickChip) => boolean;
  onToggleChip: (chip: DomainQuickChip) => void;
  filteredCount: number;
  totalCount: number;
  itemLabel?: string;
  sort: string;
  sortOptions: readonly DomainSortOption[];
  onChangeSort: (sort: string) => void;
}

/**
 * Sticky filter + sort bar matching the Food & Groceries catalog toolbar.
 */
export function DomainFilterBar({
  domain,
  activeCount,
  onOpenAllFilters,
  quickChips,
  isChipActive,
  onToggleChip,
  filteredCount,
  totalCount,
  itemLabel = "items",
  sort,
  sortOptions,
  onChangeSort,
}: DomainFilterBarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  return (
    <div
      className="sticky top-[calc(var(--header-h)+8px)] z-20 w-full flex items-center justify-between gap-2 py-1.5 px-2 sm:px-3 rounded-2xl border bg-white/95 shadow-2xs"
      style={{ borderColor: palette.cardBorder }}
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={onOpenAllFilters}
          className={cn(
            "inline-flex shrink-0 min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition border cursor-pointer"
          )}
          style={
            activeCount > 0
              ? { backgroundColor: palette.primary, color: "#FFFFFF", borderColor: palette.primaryHover }
              : { backgroundColor: palette.softBg, color: palette.darkSurface, borderColor: palette.cardBorder }
          }
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>All filters</span>
          {activeCount > 0 && (
            <span
              className="grid h-4 min-w-4 px-1 place-items-center rounded-full text-[10px] font-black"
              style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
            >
              {activeCount}
            </span>
          )}
        </button>

        {quickChips.map((chip) => {
          const active = isChipActive(chip);
          return (
            <button
              key={`${chip.key}-${chip.value}`}
              type="button"
              aria-pressed={active}
              onClick={() => onToggleChip(chip)}
              className="shrink-0 whitespace-nowrap min-h-9 rounded-xl px-3 text-xs font-bold transition border cursor-pointer"
              style={
                active
                  ? { backgroundColor: palette.primary, color: "#FFFFFF", borderColor: palette.primaryHover }
                  : { backgroundColor: palette.softBg, color: palette.darkSurface, borderColor: palette.cardBorder }
              }
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden sm:inline whitespace-nowrap text-xs font-bold" style={{ color: palette.primary }}>
          {filteredCount} of {totalCount} {itemLabel}
        </span>
        <label className="relative shrink-0">
          <span className="sr-only">Sort by</span>
          <select
            value={sort}
            onChange={(e) => onChangeSort(e.target.value)}
            className="min-h-9 max-w-[130px] sm:max-w-none appearance-none rounded-xl border bg-white pl-3 pr-7 text-xs font-bold outline-none cursor-pointer"
            style={{ borderColor: palette.cardBorder, color: palette.darkSurface }}
          >
            {sortOptions.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: palette.primary }}
          />
        </label>
      </div>
    </div>
  );
}
