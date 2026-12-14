"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";
import { scrollToSectionId } from "@/lib/scroll";

interface DomainBrandsBarProps {
  domain: Department;
  title: string;
  exploreHref: string;
  brands: string[];
  selectedBrand?: string | null;
  onSelectBrand: (brandName: string | undefined) => void;
}

/**
 * Editorial wordmark strip ("Shop by house"). Clicking a name filters the
 * catalogue by that brand and clicking it again clears it.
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
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-2">
        <h2 className="text-2xl font-display font-black tracking-tight sm:text-3xl" style={{ color: palette.darkSurface }}>
          {title}
        </h2>
        <Link href={exploreHref} className="inline-flex items-center gap-1 text-xs font-extrabold hover:underline" style={{ color: palette.primary }}>
          Explore all
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="grid grid-cols-2 border-l border-t sm:grid-cols-4" style={{ borderColor: palette.cardBorder }}>
        {brands.map((bName) => {
          const isActive = selectedBrand === bName;
          return (
            <button
              key={bName}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                onSelectBrand(isActive ? undefined : bName);
                scrollToSectionId("catalog");
              }}
              className={cn(
                "group relative flex h-20 cursor-pointer items-center justify-center border-b border-r px-3 text-center font-display text-base font-black tracking-tight transition-colors sm:h-24 sm:text-lg"
              )}
              style={{
                borderColor: palette.cardBorder,
                backgroundColor: isActive ? palette.primary : "transparent",
                color: isActive ? "#FFFFFF" : palette.darkSurface,
              }}
            >
              <span className="transition-transform duration-300 group-hover:-translate-y-0.5">{bName}</span>
              {isActive && <span className="absolute bottom-2 h-1 w-6 rounded-full" style={{ backgroundColor: palette.tertiary }} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
