"use client";

import React from "react";
import { MotionConfig } from "framer-motion";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

interface DomainStoreLayoutProps {
  domain: Department;
  /** @deprecated kept for call-site compatibility; not rendered. */
  totalCount?: number;
  /** Masthead. Each department supplies its own design. */
  heroSlot: React.ReactNode;
  /** Optional full-bleed band under the masthead (category navigation). */
  aislesSlot?: React.ReactNode;
  /** Optional sticky rail beside the catalogue (desktop only). */
  sidebarSlot?: React.ReactNode;
  catalogSlot: React.ReactNode;
  /** Optional section after the catalogue (department tools and promises). */
  toolsSlot?: React.ReactNode;
  /** Optional section at the very end (brands). */
  brandsSlot?: React.ReactNode;
  modalsSlot?: React.ReactNode;
  floatingSlot?: React.ReactNode;
}

/**
 * Page frame shared by the four department front pages. It only fixes the order
 * (masthead → navigation → products → tools → brands) and the page width; every
 * department fills the slots with its own components, so no two pages look alike.
 * Products always come straight after the navigation.
 */
export function DomainStoreLayout({
  domain,
  heroSlot,
  aislesSlot,
  sidebarSlot,
  catalogSlot,
  toolsSlot,
  brandsSlot,
  modalsSlot,
  floatingSlot,
}: DomainStoreLayoutProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const container = "mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8";

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-domain={domain}
        className="min-h-screen w-full overflow-x-clip pb-24 lg:pb-16"
        style={{ backgroundColor: palette.softBg }}
      >
        <div id="overview" className="w-full scroll-mt-[var(--header-h)]">
          {heroSlot}
        </div>

        {aislesSlot && (
          <section id="aisles" aria-label="Shop by category" className="w-full scroll-mt-[var(--header-h)]">
            {aislesSlot}
          </section>
        )}

        <div className={cn(container, "pt-5 sm:pt-6")}>
          {sidebarSlot ? (
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[268px_minmax(0,1fr)] xl:grid-cols-[284px_minmax(0,1fr)] xl:gap-7">
              <aside
                aria-label="Filters"
                className="hidden lg:sticky lg:top-[calc(var(--header-h)+14px)] lg:flex lg:max-h-[calc(100dvh-var(--header-h)-28px)] lg:flex-col lg:gap-4 lg:overflow-y-auto lg:overscroll-contain lg:pb-2 no-scrollbar"
              >
                {sidebarSlot}
              </aside>
              <div id="catalog" className="min-w-0 scroll-mt-[calc(var(--header-h)+14px)] flex flex-col gap-3.5">
                {catalogSlot}
              </div>
            </div>
          ) : (
            <div id="catalog" className="scroll-mt-[calc(var(--header-h)+14px)] flex flex-col gap-3.5">
              {catalogSlot}
            </div>
          )}
        </div>

        {toolsSlot && (
          <section id="tools" className={cn(container, "scroll-mt-[calc(var(--header-h)+14px)] pt-10 sm:pt-12")}>
            {toolsSlot}
          </section>
        )}

        {brandsSlot && (
          <section id="brands" className={cn(container, "scroll-mt-[calc(var(--header-h)+14px)] pt-10 sm:pt-12")}>
            {brandsSlot}
          </section>
        )}

        {floatingSlot}
        {modalsSlot}
      </div>
    </MotionConfig>
  );
}
