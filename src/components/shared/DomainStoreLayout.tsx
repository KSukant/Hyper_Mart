"use client";

import React from "react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { DomainStoreHeader } from "./DomainStoreHeader";

interface DomainStoreLayoutProps {
  domain: Department;
  totalCount?: number;
  heroSlot: React.ReactNode;
  aislesSlot: React.ReactNode;
  brandsSlot: React.ReactNode;
  sidebarSlot?: React.ReactNode;
  catalogSlot: React.ReactNode;
  toolsSlot: React.ReactNode;
  modalsSlot?: React.ReactNode;
  floatingSlot?: React.ReactNode;
}

/**
 * Full-bleed edge-to-edge + Asymmetric Workbench Architecture across all 4 domains:
 * - Edge-to-Edge Masthead Hero (#overview) spanning 100% viewport width
 * - Edge-to-Edge Aisle Switcher (#aisles) & Brands Strip (#brands) spanning 100% viewport width
 * - Expansive max-w-[1680px] Two-Column Workspace: Left Sticky Facet Sidebar + Right Wide Product Showcase (#catalog) & Tools (#tools)
 */
export function DomainStoreLayout({
  domain,
  heroSlot,
  aislesSlot,
  brandsSlot,
  sidebarSlot,
  catalogSlot,
  toolsSlot,
  modalsSlot,
  floatingSlot,
}: DomainStoreLayoutProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  return (
    <div
      data-domain={domain}
      className="min-h-screen w-full overflow-x-clip pb-24 lg:pb-16 transition-colors duration-200"
      style={{ backgroundColor: palette.canvasBg }}
    >
      {/* Band 1: Edge-to-Edge Architectural Domain Masthead */}
      <div id="overview" className="w-full scroll-mt-[var(--header-h)] shadow-xs">
        <DomainStoreHeader activeDomain={domain} />
        {heroSlot}
      </div>

      {/* Band 2: Edge-to-Edge Category Aisles & Brands Ribbon */}
      <div
        className="w-full border-b shadow-2xs"
        style={{
          borderColor: palette.cardBorder,
          backgroundColor: palette.bandBg,
        }}
      >
        <section
          id="aisles"
          className="scroll-mt-[calc(var(--header-h)+10px)] mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8 py-2.5"
        >
          {aislesSlot}
        </section>

        <section
          id="brands"
          className="scroll-mt-[calc(var(--header-h)+10px)] w-full border-t"
          style={{
            borderColor: palette.cardBorder,
            backgroundColor: palette.railBg,
          }}
        >
          <div className="mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8">
            {brandsSlot}
          </div>
        </section>
      </div>

      {/* Band 3: Expansive Full-Width Storefront Workspace */}
      <div className="mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6">
        {sidebarSlot ? (
          <div className="grid grid-cols-1 lg:grid-cols-[276px_minmax(0,1fr)] xl:grid-cols-[292px_minmax(0,1fr)] gap-5 xl:gap-7 items-start">
            {/* Left Sticky Facet & Feature Rail (Desktop) */}
            <aside
              aria-label="Catalog Filters and Domain Highlights"
              className="hidden lg:flex flex-col gap-4 lg:sticky lg:top-[calc(var(--header-h)+14px)]"
            >
              {sidebarSlot}
            </aside>

            {/* Right Wide Product Showcase + Bottom Assurance Strip */}
            <div className="min-w-0 flex flex-col gap-6">
              <div id="catalog" className="scroll-mt-[calc(var(--header-h)+14px)] flex flex-col gap-3.5">
                {catalogSlot}
              </div>

              <section className="pt-1">
                {toolsSlot}
              </section>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <div id="catalog" className="scroll-mt-[calc(var(--header-h)+14px)] flex flex-col gap-3.5">
              {catalogSlot}
            </div>
            <section className="pt-1">
              {toolsSlot}
            </section>
          </div>
        )}
      </div>

      {floatingSlot}
      {modalsSlot}
    </div>
  );
}
