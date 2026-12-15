"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

interface DomainBrandsBarProps {
  domain: Department;
  title: string;
  eyebrow?: string;
  exploreHref?: string;
  brands: string[];
  selectedBrand?: string | null;
  onSelectBrand: (brandName: string | undefined) => void;
}

/** Brand grid. Selecting a brand sets ?brand=; selecting it again clears it. */
export function DomainBrandsBar({
  domain,
  title,
  eyebrow,
  exploreHref,
  brands,
  selectedBrand,
  onSelectBrand,
}: DomainBrandsBarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  if (brands.length === 0) return null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          {eyebrow && (
            <span className="text-[11px] font-black uppercase tracking-[0.18em]" style={{ color: palette.secondary }}>
              {eyebrow}
            </span>
          )}
          <h2 className="font-display text-xl font-black sm:text-2xl" style={{ color: palette.darkSurface }}>
            {title}
          </h2>
        </div>
        {exploreHref && (
          <Link
            href={exploreHref}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs font-extrabold hover:underline"
            style={{ color: palette.primary }}
          >
            Explore all
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
        {brands.map((name) => {
          const active = selectedBrand === name;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectBrand(active ? undefined : name)}
              className="relative flex min-h-16 cursor-pointer items-center justify-center rounded-2xl border px-3 text-center font-display text-sm font-black tracking-tight transition hover:-translate-y-0.5 hover:shadow-sm"
              style={
                active
                  ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                  : { backgroundColor: palette.cardBg, borderColor: palette.cardBorder, color: palette.darkSurface }
              }
            >
              {name}
              {active && (
                <span
                  className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full"
                  style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
                >
                  <Check className="h-3 w-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
