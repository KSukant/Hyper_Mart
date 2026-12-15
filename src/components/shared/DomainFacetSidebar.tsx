"use client";

import React, { useState } from "react";
import { Check, ChevronDown, FileSpreadsheet } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { DomainFeatureCard, type DomainFeatureCardData } from "./DomainFeatureCard";
import { cn } from "@/lib/cn";

export interface FacetOption {
  value: string;
  label: string;
  swatchHex?: string;
}

export interface FacetGroup {
  key: string;
  label: string;
  options: FacetOption[];
  activeValue?: string;
  onSelect: (val: string | undefined) => void;
}

interface DomainFacetSidebarProps {
  domain: Department;
  title?: string;
  groups: FacetGroup[];
  activeCount: number;
  onClearAll: () => void;
  featureCard?: DomainFeatureCardData;
  /** How many groups start open (groups with an active value always start open). */
  initiallyOpen?: number;
}

/** Collapsible spec-sheet sidebar: each group folds open and closed. */
export function DomainFacetSidebar({
  domain,
  title = "Spec sheet",
  groups,
  activeCount,
  onClearAll,
  featureCard,
  initiallyOpen = 3,
}: DomainFacetSidebarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const visibleGroups = groups.filter((g) => g.options.length > 0);
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(visibleGroups.map((g, i) => [g.key, i < initiallyOpen || !!g.activeValue]))
  );

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="overflow-hidden rounded-2xl border bg-white" style={{ borderColor: palette.cardBorder }}>
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3" style={{ borderColor: palette.cardBorder }}>
          <span className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-wider" style={{ color: palette.darkSurface }}>
            <FileSpreadsheet className="h-4 w-4" style={{ color: palette.secondary }} />
            {title}
            {activeCount > 0 && (
              <span
                className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-black"
                style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
              >
                {activeCount}
              </span>
            )}
          </span>
          {activeCount > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="min-h-9 cursor-pointer px-1 text-xs font-bold hover:underline"
              style={{ color: palette.primary }}
            >
              Clear all
            </button>
          )}
        </div>

        <div>
          {visibleGroups.map((group) => {
            const isOpen = open[group.key] ?? !!group.activeValue;
            const panelId = `facet-${domain}-${group.key}`;
            return (
              <div key={group.key} className="border-b last:border-b-0" style={{ borderColor: palette.cardBorder }}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpen((prev) => ({ ...prev, [group.key]: !isOpen }))}
                  className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-4 text-left"
                >
                  <span className="text-xs font-extrabold" style={{ color: palette.darkSurface }}>
                    {group.label}
                  </span>
                  <span className="flex items-center gap-2">
                    {group.activeValue && (
                      <span className="max-w-[110px] truncate font-mono text-[10px] font-semibold" style={{ color: palette.primary }}>
                        {group.options.find((o) => o.value === group.activeValue)?.label ?? group.activeValue}
                      </span>
                    )}
                    <ChevronDown
                      className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")}
                      style={{ color: palette.primary }}
                    />
                  </span>
                </button>
                {isOpen && (
                  <ul id={panelId} className="flex flex-col pb-2">
                    {group.options.map((opt) => {
                      const active = group.activeValue === opt.value;
                      return (
                        <li key={opt.value}>
                          <button
                            type="button"
                            onClick={() => group.onSelect(active ? undefined : opt.value)}
                            aria-pressed={active}
                            className="flex min-h-9 w-full cursor-pointer items-center gap-2.5 px-4 text-left text-xs transition hover:bg-black/[0.03]"
                          >
                            <span
                              className="grid h-4 w-4 shrink-0 place-items-center rounded border"
                              style={
                                active
                                  ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                                  : { borderColor: palette.cardBorder }
                              }
                            >
                              {active && <Check className="h-3 w-3" />}
                            </span>
                            {opt.swatchHex && (
                              <span className="h-3 w-3 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: opt.swatchHex }} />
                            )}
                            <span className={cn("min-w-0 flex-1", active ? "font-bold" : "font-medium text-neutral-700")}>{opt.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {featureCard && <DomainFeatureCard domain={domain} {...featureCard} />}
    </div>
  );
}
