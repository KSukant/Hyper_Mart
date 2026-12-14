"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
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
  /** Optional link shown under the group's options (e.g. "All brands"). */
  footerLink?: { label: string; href: string };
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
  /** @deprecated the result count lives in the catalogue toolbar. */
  totalMatching?: number;
  /** @deprecated the result count lives in the catalogue toolbar. */
  totalCatalog?: number;
  /** @deprecated */
  unitLabel?: string;
  featureCard?: SidebarFeatureCard;
  /** How many groups start expanded. */
  openGroups?: number;
}

/**
 * Spec-sheet style filter rail: collapsible groups with check-list options.
 * Used by the Electronics front page.
 */
export function DomainFacetSidebar({
  domain,
  groups,
  activeCount,
  onClearAll,
  featureCard,
  openGroups = 2,
}: DomainFacetSidebarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const visibleGroups = groups.filter((g) => g.options.length > 0);
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(visibleGroups.map((g, i) => [g.key, i < openGroups]))
  );

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="overflow-hidden rounded-2xl border bg-white shadow-2xs" style={{ borderColor: palette.cardBorder }}>
        <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: palette.cardBorder }}>
          <div className="flex items-center gap-2" style={{ color: palette.darkSurface }}>
            <SlidersHorizontal className="h-4 w-4" style={{ color: palette.primary }} />
            <span className="text-sm font-display font-black">Spec filters</span>
            {activeCount > 0 && (
              <span
                className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-black"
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
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold hover:underline"
              style={{ color: palette.primary }}
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>

        <div className="divide-y" style={{ borderColor: palette.cardBorder }}>
          {visibleGroups.map((group) => {
            const isOpen = open[group.key] ?? false;
            const active = group.options.find((o) => o.value === group.activeValue);
            return (
              <div key={group.key} style={{ borderColor: palette.cardBorder }}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen((s) => ({ ...s, [group.key]: !isOpen }))}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left"
                >
                  <span className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: palette.darkSurface }}>
                    {group.label}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    {active && (
                      <span className="truncate rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: palette.primaryTint, color: palette.primary }}>
                        {active.label}
                      </span>
                    )}
                    <ChevronDown className={cn("h-4 w-4 shrink-0 text-neutral-500 transition-transform duration-200", isOpen && "rotate-180")} />
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <ul className="flex flex-col gap-0.5 px-2 pb-2.5">
                        {group.options.map((opt) => {
                          const isActive = group.activeValue === opt.value;
                          return (
                            <li key={opt.value}>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={isActive}
                                onClick={() => group.onSelect(isActive ? undefined : opt.value)}
                                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-ink transition hover:bg-neutral-50"
                              >
                                <span
                                  className="grid h-4 w-4 shrink-0 place-items-center rounded border transition"
                                  style={isActive ? { backgroundColor: palette.primary, borderColor: palette.primary } : { borderColor: palette.cardBorder }}
                                >
                                  {isActive && <Check className="h-3 w-3 text-white" />}
                                </span>
                                <span className={cn(isActive && "font-extrabold")} style={isActive ? { color: palette.primary } : undefined}>
                                  {opt.label}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      {group.footerLink && (
                        <Link
                          href={group.footerLink.href}
                          className="mx-4 mb-3 inline-flex items-center gap-1 text-[11px] font-extrabold hover:underline"
                          style={{ color: palette.primary }}
                        >
                          {group.footerLink.label}
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>

      {featureCard && <DomainFeatureCard domain={domain} card={featureCard} />}
    </div>
  );
}

/** Dark promotional card for the department's signature service. */
export function DomainFeatureCard({
  domain,
  card,
  className,
}: {
  domain: Department;
  card: SidebarFeatureCard;
  className?: string;
}) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const ctaClass =
    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-black transition hover:opacity-95";
  const ctaStyle = { backgroundColor: palette.tertiary, color: palette.tertiaryText };

  return (
    <div
      className={cn("flex flex-col justify-between gap-3 rounded-2xl p-4 text-white shadow-sm", className)}
      style={{ background: `linear-gradient(150deg, ${palette.darkSurface} 0%, ${palette.primary} 100%)` }}
    >
      <div>
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
          style={{ backgroundColor: "rgba(255,255,255,0.12)", color: palette.tertiary }}
        >
          <Sparkles className="h-3 w-3" />
          {card.badge}
        </span>
        <h3 className="mt-2 text-sm font-display font-extrabold">{card.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-white/80">{card.text}</p>
      </div>
      {card.ctaHref ? (
        <Link href={card.ctaHref} className={ctaClass} style={ctaStyle}>
          {card.ctaLabel}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      ) : (
        <button type="button" onClick={card.onCtaClick} className={ctaClass} style={ctaStyle}>
          {card.ctaLabel}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
