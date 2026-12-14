"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight, ShieldCheck } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

interface DomainStoreHeaderProps {
  activeDomain: Department;
}

/**
 * Full-bleed edge-to-edge breadcrumb & promise strip integrated atop the domain masthead.
 */
export function DomainStoreHeader({ activeDomain }: DomainStoreHeaderProps) {
  const activePalette = DOMAIN_COLOR_SETS[activeDomain];

  return (
    <div
      className="w-full border-b"
      style={{
        backgroundColor: activePalette.darkSurface,
        borderColor: "rgba(255,255,255,0.1)",
      }}
    >
      <div className="mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs font-medium text-white/70 whitespace-nowrap"
        >
          <Link href="/shop" className="hover:text-white transition">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-white/40 shrink-0" />
          <Link href="/shop#departments" className="hover:text-white transition">
            Departments
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-white/40 shrink-0" />
          <span className="font-extrabold" style={{ color: activePalette.tertiary }}>
            {activePalette.name}
          </span>
        </nav>

        <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold text-white/85 whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: activePalette.tertiary }} />
          <span>{activePalette.tagline}</span>
        </span>
      </div>
    </div>
  );
}
