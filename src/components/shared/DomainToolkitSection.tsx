"use client";

import React from "react";
import * as Icons from "lucide-react";
import { ArrowRight, ChevronRight, Info } from "lucide-react";
import { motion } from "framer-motion";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { DomainFeatureCard, type SidebarFeatureCard } from "./DomainFacetSidebar";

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
  /** @deprecated repeated the promise items; no longer rendered. */
  highlights?: readonly DomainHighlightPillar[];
  infoNote?: string;
  onItemClick?: (title: string) => void;
  /** Rendered once, inside this section. Omit when the card lives elsewhere on the page. */
  sideCard?: SidebarFeatureCard;
  /** checklist = Food, fitting = Fashion, rituals = Beauty. */
  variant: "checklist" | "fitting" | "rituals";
  eyebrow?: string;
}

const iconFor = (name: string) =>
  (Icons as unknown as Record<string, Icons.LucideIcon>)[name] ?? Icons.ShieldCheck;

const rise = (i: number) => ({
  initial: { opacity: 0, y: 12 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "0px 0px -40px 0px" },
  transition: { duration: 0.35, delay: i * 0.05 },
});

/** The department's tools and promises, shown once, after the products. */
export function DomainToolkitSection({
  domain,
  heading,
  items,
  infoNote,
  onItemClick,
  sideCard,
  variant,
  eyebrow,
}: DomainToolkitSectionProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  if (variant === "checklist") {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="rounded-2xl border bg-white p-4 sm:p-5" style={{ borderColor: palette.cardBorder }}>
          <h2 className="text-base font-display font-black sm:text-lg" style={{ color: palette.darkSurface }}>
            {heading}
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {items.map((item, i) => {
              const Icon = iconFor(item.icon);
              return (
                <motion.li key={item.title} {...rise(i)}>
                  <button
                    type="button"
                    onClick={() => onItemClick?.(item.title)}
                    className="group flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-neutral-50"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ backgroundColor: palette.primaryTint, color: palette.primary }}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-extrabold text-ink">{item.title}</span>
                      <span className="block text-xs text-muted">{item.text}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-hover:translate-x-0.5" />
                  </button>
                </motion.li>
              );
            })}
          </ul>
          {infoNote && (
            <p className="mt-3 flex items-start gap-2 border-t pt-3 text-xs font-medium text-muted" style={{ borderColor: palette.cardBorder }}>
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: palette.secondary }} />
              {infoNote}
            </p>
          )}
        </div>
        {sideCard && <DomainFeatureCard domain={domain} card={sideCard} className="p-5 sm:p-6" />}
      </div>
    );
  }

  if (variant === "fitting") {
    return (
      <div className="border-t pt-8" style={{ borderColor: palette.cardBorder }}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            {eyebrow && (
              <span className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: palette.secondary }}>
                {eyebrow}
              </span>
            )}
            <h2 className="mt-1 text-2xl font-display font-black tracking-tight sm:text-3xl" style={{ color: palette.darkSurface }}>
              {heading}
            </h2>
          </div>
          {infoNote && <p className="max-w-md text-xs italic text-muted">{infoNote}</p>}
        </div>
        <ol className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
          {items.map((item, i) => (
            <motion.li key={item.title} {...rise(i)}>
              <button type="button" onClick={() => onItemClick?.(item.title)} className="group flex w-full cursor-pointer flex-col gap-1.5 border-t-2 pt-3 text-left" style={{ borderColor: palette.primary }}>
                <span className="text-xs font-black tabular-nums" style={{ color: palette.tertiary }}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="text-base font-display font-extrabold leading-tight text-ink">{item.title}</span>
                <span className="text-xs text-muted">{item.text}</span>
                <span className="mt-1 inline-flex items-center gap-1 text-xs font-extrabold" style={{ color: palette.primary }}>
                  Open
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                </span>
              </button>
            </motion.li>
          ))}
        </ol>
      </div>
    );
  }

  // rituals
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-center text-xl font-display font-black sm:text-2xl" style={{ color: palette.primary }}>
        {heading}
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
        {sideCard && <DomainFeatureCard domain={domain} card={sideCard} className="rounded-3xl p-5 sm:p-6" />}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {items.map((item, i) => {
            const Icon = iconFor(item.icon);
            return (
              <motion.button
                key={item.title}
                type="button"
                onClick={() => onItemClick?.(item.title)}
                {...rise(i)}
                className="group flex cursor-pointer flex-col items-center gap-2 rounded-3xl border bg-white px-3 py-4 text-center transition-shadow hover:shadow-md"
                style={{ borderColor: palette.cardBorder }}
              >
                <span
                  className="grid h-12 w-12 place-items-center rounded-full transition-transform duration-300 group-hover:rotate-6 group-hover:scale-110"
                  style={{ background: `linear-gradient(135deg, ${palette.tertiaryTint}, ${palette.primaryTint})`, color: palette.primary }}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span className="text-xs font-extrabold leading-tight text-ink">{item.title}</span>
                <span className="text-[11px] leading-tight text-muted">{item.text}</span>
              </motion.button>
            );
          })}
        </div>
      </div>
      {infoNote && (
        <p className="mx-auto flex max-w-2xl items-start gap-2 text-center text-xs font-medium text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: palette.secondary }} />
          {infoNote}
        </p>
      )}
    </div>
  );
}
