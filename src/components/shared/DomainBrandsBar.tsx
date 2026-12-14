"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Tag } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

interface DomainBrandsBarProps {
  domain: Department;
  title: string;
  exploreHref: string;
  brands: string[];
  selectedBrand?: string | null;
  onSelectBrand: (brandName: string | undefined) => void;
}

/**
 * Integrated tinted Brand selector bar placed directly inside the Zone 2 Navigation Deck
 * right above #catalog, removing standalone box clutter while preserving 1-click brand filtering.
 */
export function DomainBrandsBar({
  domain,
  title,
  exploreHref,
  brands,
  selectedBrand,
  onSelectBrand,
}: DomainBrandsBarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  return (
    <div className="py-2 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 min-w-0">
        <span
          className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider shrink-0 pr-1"
          style={{ color: palette.primary }}
        >
          <Tag className="w-3 h-3" style={{ color: palette.secondary }} />
          <span>{title}:</span>
        </span>

        {brands.map((bName) => {
          const isActive = selectedBrand === bName;
          return (
            <button
              key={bName}
              type="button"
              onClick={() => onSelectBrand(isActive ? undefined : bName)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-extrabold transition cursor-pointer whitespace-nowrap shrink-0",
                isActive ? "shadow-xs" : "hover:shadow-2xs"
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
              {isActive && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: palette.tertiary }}
                />
              )}
              <span>{bName}</span>
            </button>
          );
        })}
      </div>

      <Link
        href={exploreHref}
        className="inline-flex items-center gap-1 text-xs font-extrabold hover:underline shrink-0 self-end md:self-auto"
        style={{ color: palette.primary }}
      >
        <span>Explore all</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}
