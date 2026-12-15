"use client";

import React from "react";
import { ArrowUpRight, CheckCircle2, Info, ShieldCheck } from "lucide-react";
import { iconByName, type LucideIcon } from "@/lib/iconRegistry";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS, type DomainPaletteSpec } from "@/lib/domainThemes";
import { DomainFeatureCard, type DomainFeatureCardData } from "./DomainFeatureCard";

export interface PromiseToolItem {
  readonly icon: string;
  readonly title: string;
  readonly text: string;
}

export type ToolkitVariant = "checklist" | "fitting" | "rituals";

interface DomainToolkitSectionProps {
  domain: Department;
  variant: ToolkitVariant;
  eyebrow?: string;
  heading: string;
  items: readonly PromiseToolItem[];
  infoNote?: string;
  onItemClick: (title: string) => void;
  sideCard?: DomainFeatureCardData;
}

const iconFor = (name: string) => iconByName(name, ShieldCheck);

/** Promises and tools shown after the products. Every item is a button. */
export function DomainToolkitSection({
  domain,
  variant,
  eyebrow,
  heading,
  items,
  infoNote,
  onItemClick,
  sideCard,
}: DomainToolkitSectionProps) {
  const palette = DOMAIN_COLOR_SETS[domain];

  const header = (
    <header className="flex flex-col gap-1">
      {eyebrow && (
        <span className="text-[11px] font-black uppercase tracking-[0.18em]" style={{ color: palette.secondary }}>
          {eyebrow}
        </span>
      )}
      <h2 className="font-display text-xl font-black sm:text-2xl" style={{ color: palette.darkSurface }}>
        {heading}
      </h2>
    </header>
  );

  const note = infoNote ? <InfoNote palette={palette} text={infoNote} /> : null;
  const card = sideCard ? <DomainFeatureCard domain={domain} {...sideCard} /> : null;

  if (variant === "checklist") {
    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4 rounded-2xl border bg-white p-4 sm:p-6" style={{ borderColor: palette.cardBorder }}>
          {header}
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {items.map((item) => (
              <li key={item.title} className="border-t" style={{ borderColor: palette.cardBorder }}>
                <button
                  type="button"
                  onClick={() => onItemClick(item.title)}
                  className="group flex min-h-12 w-full cursor-pointer items-start gap-3 py-3 text-left"
                >
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" style={{ color: palette.secondary }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold text-ink group-hover:underline">{item.title}</span>
                    <span className="block text-xs text-muted">{item.text}</span>
                  </span>
                  <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 opacity-40 transition group-hover:opacity-100" style={{ color: palette.primary }} />
                </button>
              </li>
            ))}
          </ul>
          {note}
        </div>
        {card}
      </div>
    );
  }

  if (variant === "fitting") {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
          {items.map((item) => {
            const Icon = iconFor(item.icon);
            return (
              <button
                key={item.title}
                type="button"
                onClick={() => onItemClick(item.title)}
                className="group flex cursor-pointer flex-col gap-6 rounded-3xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md sm:p-5"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <span
                  className="grid h-11 w-11 place-items-center rounded-full transition group-hover:scale-105"
                  style={{ backgroundColor: palette.primary, color: palette.tertiary }}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span>
                  <span className="block font-display text-base font-black leading-tight" style={{ color: palette.darkSurface }}>
                    {item.title}
                  </span>
                  <span className="mt-1 block text-xs text-muted">{item.text}</span>
                </span>
              </button>
            );
          })}
        </div>
        {note}
      </div>
    );
  }

  // rituals
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex flex-col gap-5">
        {header}
        <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item, i) => {
            const Icon = iconFor(item.icon);
            return (
              <li key={item.title}>
                <button
                  type="button"
                  onClick={() => onItemClick(item.title)}
                  className="group flex h-full min-h-12 w-full cursor-pointer items-start gap-3 rounded-2xl border bg-white/80 p-4 text-left transition hover:bg-white hover:shadow-sm"
                  style={{ borderColor: palette.cardBorder }}
                >
                  <span className="font-display text-2xl font-black leading-none" style={{ color: palette.tertiary }}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-extrabold" style={{ color: palette.darkSurface }}>
                      <Icon className="h-4 w-4 shrink-0" style={{ color: palette.secondary }} />
                      {item.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{item.text}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {note}
      </div>
      {card}
    </div>
  );
}

export function InfoNote({
  palette,
  text,
  icon: Icon = Info,
}: {
  palette: DomainPaletteSpec;
  text: string;
  icon?: LucideIcon;
}) {
  return (
    <p
      className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium"
      style={{ backgroundColor: palette.softBg, borderColor: palette.cardBorder, color: palette.primary }}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: palette.secondary }} />
      <span>{text}</span>
    </p>
  );
}
