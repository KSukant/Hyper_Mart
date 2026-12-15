"use client";

import React from "react";
import { MotionConfig } from "framer-motion";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

interface DomainStoreLayoutProps {
  domain: Department;
  heroSlot: React.ReactNode;
  aislesSlot?: React.ReactNode;
  sidebarSlot?: React.ReactNode;
  catalogSlot: React.ReactNode;
  toolsSlot?: React.ReactNode;
  brandsSlot?: React.ReactNode;
  modalsSlot?: React.ReactNode;
  floatingSlot?: React.ReactNode;
}

const CONTAINER = "mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8";
const ANCHOR = "scroll-mt-[var(--header-h)]";

/**
 * Page frame shared by the four department front pages.
 * It fixes only the order and width of the slots; every department fills them
 * with its own components, so no look is imposed here.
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

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-domain={domain}
        className="min-h-screen w-full overflow-x-clip pb-24 lg:pb-16"
        style={{ backgroundColor: palette.softBg }}
      >
        <div id="overview" className={ANCHOR}>
          {heroSlot}
        </div>

        {aislesSlot && (
          <section id="aisles" aria-label={`${palette.shortName} categories`} className={ANCHOR}>
            {aislesSlot}
          </section>
        )}

        <div className={`${CONTAINER} pt-5 sm:pt-6`}>
          {sidebarSlot ? (
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[268px_minmax(0,1fr)] xl:grid-cols-[284px_minmax(0,1fr)] xl:gap-7">
              <aside
                aria-label={`${palette.shortName} filters`}
                className="hidden lg:block lg:sticky lg:top-[calc(var(--header-h)+14px)] lg:max-h-[calc(100dvh-var(--header-h)-28px)] lg:overflow-y-auto no-scrollbar"
              >
                {sidebarSlot}
              </aside>
              <div id="catalog" className={`${ANCHOR} flex min-w-0 flex-col gap-3.5`}>
                {catalogSlot}
              </div>
            </div>
          ) : (
            <div id="catalog" className={`${ANCHOR} flex min-w-0 flex-col gap-3.5`}>
              {catalogSlot}
            </div>
          )}
        </div>

        {toolsSlot && (
          <section id="tools" className={`${ANCHOR} ${CONTAINER} pt-10 sm:pt-12`}>
            {toolsSlot}
          </section>
        )}

        {brandsSlot && (
          <section id="brands" className={`${ANCHOR} ${CONTAINER} pt-10 sm:pt-12`}>
            {brandsSlot}
          </section>
        )}

        {floatingSlot}
        {modalsSlot}
      </div>
    </MotionConfig>
  );
}
