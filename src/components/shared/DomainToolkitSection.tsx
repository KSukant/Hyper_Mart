"use client";

import React from "react";
import Link from "next/link";
import * as Icons from "lucide-react";
import { ArrowRight, Info, Sparkles } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

export interface PromiseToolItem {
  readonly icon: string;
  readonly title: string;
  readonly text: string;
}

export interface DomainHighlightPillar {
  readonly icon: string;
  readonly title: string;
  readonly subtitle: string;
}

interface DomainToolkitSectionProps {
  domain: Department;
  heading: string;
  items: readonly PromiseToolItem[];
  highlights?: readonly DomainHighlightPillar[];
  infoNote?: string;
  onItemClick?: (title: string) => void;
  sideCard: {
    badge: string;
    title: string;
    text: string;
    ctaLabel: string;
    ctaHref?: string;
    onCtaClick?: () => void;
  };
}

const iconFor = (name: string) =>
  (Icons as unknown as Record<string, Icons.LucideIcon>)[name] ?? Icons.ShieldCheck;

/**
 * Interactive Domain Guarantee Studio & Highlights anchored neatly across the main catalog column.
 * On desktop, spans full main column width smoothly (since sideCard lives in the Left Facet Sidebar);
 * on mobile/tablet, renders sideCard right underneath for full parity.
 */
export function DomainToolkitSection({
  domain,
  heading,
  items,
  highlights,
  infoNote,
  onItemClick,
  sideCard,
}: DomainToolkitSectionProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  return (
    <div id="tools" className="scroll-mt-[calc(var(--header-h)+14px)] space-y-4">
      <div
        className="rounded-2xl border p-4 sm:p-5 shadow-2xs flex flex-col gap-3.5"
        style={{
          backgroundColor: palette.bandBg,
          borderColor: palette.cardBorder,
          borderTopWidth: "4px",
          borderTopColor: palette.secondary,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            className="font-display font-black text-base"
            style={{ color: palette.darkSurface }}
          >
            {heading}
          </h3>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
            style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
          >
            Interactive Guides
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {items.map((item) => {
            const Icon = iconFor(item.icon);
            return (
              <button
                key={item.title}
                type="button"
                onClick={() => onItemClick?.(item.title)}
                className="group flex flex-col justify-between gap-2 rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-xs cursor-pointer"
                style={{
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                }}
              >
                <span
                  className="grid h-8 w-8 place-items-center rounded-lg transition-transform group-hover:scale-105"
                  style={{ backgroundColor: palette.primaryTint, color: palette.primary }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <span className="block text-xs font-extrabold text-ink leading-snug">
                    {item.title}
                  </span>
                  <span className="block text-[11px] text-muted leading-tight mt-0.5">
                    {item.text}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {highlights && highlights.length > 0 && (
          <div
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl p-3 border"
            style={{
              backgroundColor: palette.railBg,
              borderColor: palette.cardBorder,
            }}
          >
            {highlights.map((pillar) => {
              const PIcon = iconFor(pillar.icon);
              return (
                <div key={pillar.title} className="flex items-center gap-2.5">
                  <span
                    className="grid h-8 w-8 place-items-center rounded-lg shrink-0"
                    style={{
                      backgroundColor: palette.primary,
                      color: "#FFFFFF",
                    }}
                  >
                    <PIcon className="w-4 h-4 stroke-[2.2]" />
                  </span>
                  <div>
                    <p className="text-xs font-extrabold" style={{ color: palette.primary }}>
                      {pillar.title}
                    </p>
                    <p className="text-[11px] text-muted">{pillar.subtitle}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {infoNote && (
          <div
            className="flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-medium border"
            style={{
              backgroundColor: palette.softBg,
              borderColor: palette.cardBorder,
              color: palette.primary,
            }}
          >
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: palette.secondary }} />
            <span>{infoNote}</span>
          </div>
        )}
      </div>

      {/* Mobile/Tablet Highlight CTA Card (desktop renders this in the Left Sidebar Workbench) */}
      <div
        className="lg:hidden flex flex-col justify-between gap-3 rounded-2xl p-5 text-white shadow-sm border"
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
            {sideCard.badge}
          </span>
          <h3 className="mt-2.5 text-base font-display font-extrabold">{sideCard.title}</h3>
          <p className="mt-1 text-xs text-white/85 leading-relaxed">{sideCard.text}</p>
        </div>

        {sideCard.ctaHref ? (
          <Link
            href={sideCard.ctaHref}
            className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black transition hover:opacity-95"
            style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
          >
            <span>{sideCard.ctaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        ) : (
          <button
            type="button"
            onClick={sideCard.onCtaClick}
            className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black transition hover:opacity-95 cursor-pointer"
            style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}
          >
            <span>{sideCard.ctaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
