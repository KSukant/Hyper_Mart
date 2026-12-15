"use client";

import React from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import type { FacetGroup } from "./DomainFacetSidebar";
import { cn } from "@/lib/cn";

interface DomainFacetPanelProps {
  domain: Department;
  title?: string;
  groups: FacetGroup[];
  activeCount: number;
  onClearAll: () => void;
  className?: string;
}

/** The filter groups laid out as an open refine panel above the grid (desktop). */
export function DomainFacetPanel({
  domain,
  title = "Refine",
  groups,
  activeCount,
  onClearAll,
  className,
}: DomainFacetPanelProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const visibleGroups = groups.filter((g) => g.options.length > 0);

  return (
    <div
      className={cn("rounded-3xl border bg-white/80 p-5 ", className)}
      style={{ borderColor: palette.cardBorder }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 font-display text-base font-black" style={{ color: palette.darkSurface }}>
          <SlidersHorizontal className="h-4 w-4" style={{ color: palette.secondary }} />
          {title}
        </span>
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="min-h-9 cursor-pointer px-1 text-xs font-bold hover:underline"
            style={{ color: palette.primary }}
          >
            Clear all ({activeCount})
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 xl:grid-cols-4">
        {visibleGroups.map((group) => (
          <fieldset key={group.key} className="min-w-0">
            <legend className="mb-2 text-[11px] font-black uppercase tracking-wider" style={{ color: palette.secondary }}>
              {group.label}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {group.options.map((opt) => {
                const active = group.activeValue === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => group.onSelect(active ? undefined : opt.value)}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-semibold transition"
                    style={
                      active
                        ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                        : { backgroundColor: palette.cardBg, borderColor: palette.cardBorder, color: palette.darkSurface }
                    }
                  >
                    {active && <Check className="h-3 w-3" />}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}
