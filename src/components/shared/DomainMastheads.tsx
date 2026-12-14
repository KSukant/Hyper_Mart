"use client";

import React from "react";
import * as Icons from "lucide-react";
import { motion } from "framer-motion";
import { Check, MapPin, Sliders, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { ProductArt } from "@/components/product/ProductArt";
import { DomainBreadcrumb } from "./DomainBreadcrumb";
import { DomainSearchField } from "./DomainSearchField";
import type { PromiseToolItem } from "./DomainToolkitSection";
import { cn } from "@/lib/cn";

export interface MastheadSearch {
  placeholder: string;
  value: string;
  onChange: (q: string) => void;
  onSubmit: (q: string) => void;
  onClear?: () => void;
  suggestions?: string[];
  onSuggestionPick?: (term: string) => void;
}

const container = "mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8";
const iconFor = (name: string) =>
  (Icons as unknown as Record<string, Icons.LucideIcon>)[name] ?? Icons.ShieldCheck;

const enter = (delay = 0) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, ease: "easeOut" as const, delay },
});

function DeliveryPill({ text, color, onDark = true }: { text: string; color: string; onDark?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold",
        onDark ? "bg-white/10 text-white/90 ring-1 ring-white/15" : "bg-white text-ink ring-1 ring-black/5"
      )}
    >
      <MapPin className="h-3 w-3 shrink-0" style={{ color }} />
      {text}
    </span>
  );
}

/* ───────────────────────── Food: compact market band ───────────────────────── */

export function FoodMasthead({ search, deliveryNote }: { search: MastheadSearch; deliveryNote: string }) {
  const p = DOMAIN_COLOR_SETS.food;
  return (
    <section className="relative w-full overflow-hidden" style={{ background: `linear-gradient(100deg, ${p.darkSurface} 0%, ${p.primary} 70%, ${p.primaryHover} 100%)` }}>
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full opacity-25 blur-3xl" style={{ backgroundColor: p.tertiary }} />
      <div className={cn(container, "relative flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between lg:gap-8 lg:py-5")}>
        <motion.div {...enter()} className="flex min-w-0 flex-col gap-1.5">
          <DomainBreadcrumb domain="food" tone="onDark" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-xl font-display font-black tracking-tight text-white sm:text-2xl lg:text-[28px]">{p.heroTitle}</h1>
            <DeliveryPill text={deliveryNote} color={p.tertiary} />
          </div>
          <p className="hidden text-xs font-medium text-white/75 sm:block">{p.tagline}</p>
        </motion.div>
        <motion.div {...enter(0.08)} className="w-full lg:max-w-xl">
          <DomainSearchField domain="food" {...search} />
        </motion.div>
      </div>
    </section>
  );
}

/* ───────────────────────── Fashion: editorial lookbook ───────────────────────── */

export function FashionMasthead({
  search,
  deliveryNote,
  collage,
  feature,
}: {
  search: MastheadSearch;
  deliveryNote: string;
  collage: Product[];
  feature: { badge: string; title: string; text: string; ctaLabel: string; active: boolean; onCta: () => void };
}) {
  const p = DOMAIN_COLOR_SETS.fashion;
  const [a, b, c] = collage;
  return (
    <section className="relative w-full overflow-hidden" style={{ background: `radial-gradient(ellipse 70% 120% at 85% 10%, ${p.secondary}55 0%, transparent 60%), linear-gradient(120deg, ${p.darkSurface} 0%, ${p.primary} 100%)` }}>
      <div className={cn(container, "grid grid-cols-1 items-center gap-6 py-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-10 lg:py-6")}>
        <div className="flex min-w-0 flex-col gap-3">
          <motion.div {...enter()} className="flex flex-wrap items-center gap-2">
            <DomainBreadcrumb domain="fashion" tone="onDark" />
          </motion.div>
          <motion.div {...enter(0.05)}>
            <span className="text-[11px] font-black uppercase tracking-[0.22em]" style={{ color: p.tertiary }}>
              {p.eyebrow}
            </span>
            <h1 className="mt-1.5 text-3xl font-display font-black leading-[1.05] tracking-tight text-white sm:text-4xl xl:text-[44px]">
              {p.heroTitle}
            </h1>
          </motion.div>
          <motion.div {...enter(0.1)} className="flex flex-col items-start gap-2.5">
            <DeliveryPill text={deliveryNote} color={p.tertiary} />
            <DomainSearchField domain="fashion" size="lg" className="max-w-xl self-stretch" {...search} />
          </motion.div>
          <motion.div {...enter(0.15)} className="flex max-w-xl flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-white/10 p-3 ring-1 ring-white/15">
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider" style={{ color: p.tertiary }}>
                <Sparkles className="h-3 w-3" />
                {feature.badge}
              </span>
              <p className="text-sm font-extrabold text-white">{feature.title}</p>
              <p className="hidden text-xs text-white/75 sm:block">{feature.text}</p>
            </div>
            <button
              type="button"
              aria-pressed={feature.active}
              onClick={feature.onCta}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition hover:opacity-90"
              style={feature.active ? { backgroundColor: "#FFFFFF", color: p.primary } : { backgroundColor: p.tertiary, color: p.tertiaryText }}
            >
              {feature.active && <Check className="h-3.5 w-3.5" />}
              {feature.active ? "Showing rentable" : feature.ctaLabel}
            </button>
          </motion.div>
        </div>

        {a && (
          <div className="hidden h-[250px] grid-cols-[1.2fr_1fr] grid-rows-2 gap-3 md:grid lg:h-[270px]">
            {[a, b, c].map((prod, i) =>
              prod ? (
                <motion.div
                  key={prod.id}
                  initial={{ opacity: 0, scale: 0.96, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.1 + i * 0.1, ease: "easeOut" }}
                  className={cn("overflow-hidden rounded-3xl bg-white shadow-lg ring-1 ring-white/20", i === 0 && "row-span-2")}
                >
                  <ProductArt product={prod} fit="cover" priority={i === 0} className="h-full w-full transition-transform duration-700 hover:scale-105" />
                </motion.div>
              ) : null
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ───────────────────────── Electronics: spec studio + service desk ───────────────────────── */

export function ElectronicsMasthead({
  search,
  deliveryNote,
  onCompare,
  tools,
  onToolClick,
  children,
}: {
  search: MastheadSearch;
  deliveryNote: string;
  onCompare: () => void;
  tools: readonly PromiseToolItem[];
  onToolClick: (title: string) => void;
  /** Category segments, attached to the bottom edge. */
  children?: React.ReactNode;
}) {
  const p = DOMAIN_COLOR_SETS.electronics;
  return (
    <section
      className="relative w-full overflow-hidden"
      style={{
        backgroundColor: p.darkSurface,
        backgroundImage: `linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(115deg, ${p.darkSurface} 0%, ${p.primary} 100%)`,
        backgroundSize: "28px 28px, 28px 28px, 100% 100%",
      }}
    >
      <div className={cn(container, "flex flex-col gap-5 pt-5 lg:pt-6")}>
        <div className="grid grid-cols-1 items-center gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] xl:gap-10">
          <motion.div {...enter()} className="flex min-w-0 flex-col gap-2.5">
            <DomainBreadcrumb domain="electronics" tone="onDark" />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h1 className="text-2xl font-display font-black tracking-tight text-white sm:text-3xl">{p.heroTitle}</h1>
              <DeliveryPill text={deliveryNote} color={p.secondary} />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <DomainSearchField domain="electronics" className="sm:max-w-lg" {...search} />
              <button
                type="button"
                onClick={onCompare}
                className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-black shadow-sm transition hover:brightness-110"
                style={{ backgroundColor: p.tertiary, color: p.tertiaryText }}
              >
                <Sliders className="h-4 w-4" />
                Compare models
              </button>
            </div>
          </motion.div>

          <motion.div {...enter(0.08)} className="hidden lg:block">
            <ServiceDesk tools={tools} onToolClick={onToolClick} />
          </motion.div>
        </div>
        {children}
      </div>
    </section>
  );
}

/**
 * Electronics tools. Shown in the masthead on large screens and, on phones and
 * tablets, after the products (the page renders it there with `lg:hidden`).
 */
export function ServiceDesk({
  tools,
  onToolClick,
  className,
  tone = "onDark",
}: {
  tools: readonly PromiseToolItem[];
  onToolClick: (title: string) => void;
  className?: string;
  tone?: "onDark" | "onLight";
}) {
  const p = DOMAIN_COLOR_SETS.electronics;
  const dark = tone === "onDark";
  return (
    <div aria-label="Service desk" className={className}>
      <span className={cn("mb-2 block text-[10px] font-black uppercase tracking-[0.2em]", dark ? "text-white/55" : "text-[#1D4E89]")}>
        Service desk
      </span>
      <div className="flex gap-2 overflow-x-auto no-scrollbar xl:grid xl:grid-cols-5">
        {tools.map((t) => {
          const Icon = iconFor(t.icon);
          return (
            <button
              key={t.title}
              type="button"
              onClick={() => onToolClick(t.title)}
              className={cn(
                "group flex w-36 shrink-0 cursor-pointer flex-col gap-2 rounded-xl border p-3 text-left transition hover:-translate-y-0.5 xl:w-auto",
                dark ? "border-white/10 bg-white/[0.06] hover:border-white/25 hover:bg-white/10" : "bg-white hover:shadow-sm"
              )}
              style={dark ? undefined : { borderColor: p.cardBorder }}
            >
              <Icon className="h-5 w-5 transition-transform group-hover:scale-110" style={{ color: dark ? p.secondary : p.primary }} />
              <span className={cn("text-xs font-extrabold leading-tight", dark ? "text-white" : "text-ink")}>{t.title}</span>
              <span className={cn("text-[10px] leading-tight", dark ? "text-white/60" : "text-muted")}>{t.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────── Beauty: soft gallery ───────────────────────── */

export function BeautyMasthead({
  search,
  deliveryNote,
  children,
}: {
  search: MastheadSearch;
  deliveryNote: string;
  /** Category bubbles. */
  children?: React.ReactNode;
}) {
  const p = DOMAIN_COLOR_SETS.beauty;
  return (
    <section
      className="relative w-full overflow-hidden border-b"
      style={{
        borderColor: p.cardBorder,
        background: `radial-gradient(ellipse 50% 90% at 10% 0%, ${p.tertiaryTint} 0%, transparent 70%), radial-gradient(ellipse 45% 90% at 95% 20%, ${p.primaryTint} 0%, transparent 70%), ${p.softBg}`,
      }}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute left-[8%] top-10 h-24 w-24 rounded-full blur-2xl"
        style={{ backgroundColor: p.tertiary, opacity: 0.35 }}
        animate={{ y: [0, -10, 0] }}
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute right-[10%] top-6 h-20 w-20 rounded-full blur-2xl"
        style={{ backgroundColor: p.secondary, opacity: 0.2 }}
        animate={{ y: [0, 12, 0] }}
        transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
      />
      <div className={cn(container, "relative flex flex-col items-center gap-3 py-5 text-center sm:py-6")}>
        <motion.div {...enter()}>
          <DomainBreadcrumb domain="beauty" tone="onLight" className="justify-center" />
        </motion.div>
        <motion.div {...enter(0.05)} className="flex flex-col items-center gap-1.5">
          <span className="hidden text-[11px] font-black uppercase tracking-[0.2em] sm:block" style={{ color: p.secondary }}>
            {p.eyebrow}
          </span>
          <h1 className="text-2xl font-display font-black tracking-tight sm:text-3xl" style={{ color: p.primary }}>
            {p.heroTitle}
          </h1>
          <DeliveryPill text={deliveryNote} color={p.primary} onDark={false} />
        </motion.div>
        <motion.div {...enter(0.1)} className="w-full max-w-xl">
          <DomainSearchField domain="beauty" {...search} />
        </motion.div>
        {children && (
          <motion.div {...enter(0.15)} className="mt-1 w-full">
            {children}
          </motion.div>
        )}
      </div>
    </section>
  );
}
