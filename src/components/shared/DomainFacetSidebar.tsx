"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Check, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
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

export interface SidebarFeatureCard {
  badge: string;
  title: string;
  text: string;
  ctaLabel: string;
  ctaHref?: string;
  onCtaClick?: () => void;
}

interface DomainFacetSidebarProps {
  domain: Department;
  groups: FacetGroup[];
  activeCount: number;
  onClearAll: () => void;
  totalMatching: number;
  totalCatalog: number;
  unitLabel: string;
  featureCard?: SidebarFeatureCard;
}

/**
 * Interactive Left Sticky Facet Workbench utilizing wide desktop space across all 4 domains.
 * Renders domain-specific filters live without requiring extra modal clicks, plus the domain's dark feature card.
 */
export function DomainFacetSidebar({
  domain,
  groups,
  activeCount,
  onClearAll,
  totalMatching,
  totalCatalog,
  unitLabel,
  featureCard,
}: DomainFacetSidebarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const visibleGroups = groups.filter((g) => g.options.length > 0);

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* Main Interactive Facet Workbench */}
      <div
        className="overflow-hidden rounded-2xl border shadow-2xs"
        style={{
          backgroundColor: palette.railBg,
          borderColor: palette.cardBorder,
        }}
      >
        {/* Colored Header Bar */}
        <div
          className="flex items-center justify-between px-4 py-3 text-white"
          style={{ backgroundColor: palette.primary }}
        >
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4" style={{ color: palette.tertiary }} />
            <span className="text-xs font-extrabold uppercase tracking-wider">
              Filter {palette.shortName}
            </span>
            {activeCount > 0 && (
              <span
                className="grid min-w-5 h-5 px-1.5 place-items-center rounded-full text-[10px] font-black"
                style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
              >
                {activeCount}
              </span>
            )}
          </div>

          {activeCount > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2 py-1 text-[10px] font-bold text-white transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Live Match Summary Strip */}
        <div
          className="px-4 py-2 text-[11px] font-bold border-b flex items-center justify-between"
          style={{
            backgroundColor: palette.bandBg,
            borderColor: palette.cardBorder,
            color: palette.primary,
          }}
        >
          <span>Catalog Match</span>
          <span>
            {totalMatching} / {totalCatalog} {unitLabel}
          </span>
        </div>

        {/* Facet Groups */}
        <div className="divide-y" style={{ borderColor: palette.cardBorder }}>
          {visibleGroups.map((group) => (
            <div key={group.key} className="px-4 py-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span
                  className="text-[11px] font-extrabold uppercase tracking-wider"
                  style={{ color: palette.primary }}
                >
                  {group.label}
                </span>
                {group.activeValue && (
                  <button
                    type="button"
                    onClick={() => group.onSelect(undefined)}
                    className="text-[10px] font-bold hover:underline cursor-pointer"
                    style={{ color: palette.primary }}
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {group.options.map((opt) => {
                  const isActive = group.activeValue === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => group.onSelect(isActive ? undefined : opt.value)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer text-left",
                        isActive ? "shadow-2xs" : "hover:shadow-2xs"
                      )}
                      style={
                        isActive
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
                      {opt.swatchHex && (
                        <span
                          className="h-2.5 w-2.5 rounded-full border border-black/20 shrink-0"
                          style={{ backgroundColor: opt.swatchHex }}
                        />
                      )}
                      <span>{opt.label}</span>
                      {isActive && <Check className="w-3 h-3 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Domain Highlight Action Card Anchored Cleanly in Left Column */}
      {featureCard && (
        <div
          className="flex flex-col justify-between gap-3 rounded-2xl p-4 text-white shadow-sm border"
          style={{
            backgroundColor: palette.darkSurface,
            borderColor: palette.primary,
          }}
        >
          <div>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
              style={{ backgroundColor: "rgba(255,255,255,0.12)", color: palette.tertiary }}
            >
              <Sparkles className="w-3 h-3" />
              {featureCard.badge}
            </span>
            <h3 className="mt-2 text-sm font-display font-extrabold">{featureCard.title}</h3>
            <p className="mt-1 text-xs text-white/80 leading-relaxed">{featureCard.text}</p>
          </div>

          {featureCard.ctaHref ? (
            <Link
              href={featureCard.ctaHref}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition hover:opacity-95"
              style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
            >
              <span>{featureCard.ctaLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={featureCard.onCtaClick}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition hover:opacity-95 cursor-pointer"
              style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
            >
              <span>{featureCard.ctaLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

