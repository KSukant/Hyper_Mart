import React from "react";
import { motion } from "framer-motion";
import { Check, MapPin, Sliders, Sparkles, Truck, Wrench } from "lucide-react";
import { iconByName, type LucideIcon } from "@/lib/iconRegistry";
import type { Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { ProductArt } from "@/components/product/ProductArt";
import { DomainBreadcrumb } from "./DomainBreadcrumb";
import { DomainSearchField, type DomainSearchFieldProps } from "./DomainSearchField";
import { cn } from "@/lib/cn";

export type MastheadSearch = Omit<DomainSearchFieldProps, "domain" | "size" | "tone" | "className">;

const CONTAINER = "mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8";

/**
 * Masthead content slides in once. No opacity fade: the server HTML must paint
 * straight away, since the masthead title is the page's largest element (LCP).
 */
function Enter({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ y: 10 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

function DeliveryPill({ text, bg, fg, iconColor, icon: Icon = MapPin }: { text: string; bg: string; fg: string; iconColor: string; icon?: LucideIcon }) {
  return (
    <span
      className="inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
      style={{ backgroundColor: bg, color: fg }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: iconColor }} />
      {text}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Shared compact hero masthead (Food structure for all 4 domains)     */
/* ------------------------------------------------------------------ */

export function DomainHeroMasthead({
  domain,
  deliveryNote,
  search,
  actionSlot,
}: {
  domain: Department;
  deliveryNote: string;
  search: MastheadSearch;
  actionSlot?: React.ReactNode;
}) {
  const p = DOMAIN_COLOR_SETS[domain];
  return (
    <section
      className="relative overflow-hidden"
      style={{ background: `linear-gradient(100deg, ${p.darkSurface} 0%, ${p.primary} 55%, ${p.primaryHover} 100%)` }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full opacity-35 blur-3xl"
        style={{ backgroundColor: p.tertiary }}
      />
      <Enter className={cn(CONTAINER, "relative flex flex-col gap-3 py-4 lg:min-h-[120px] lg:flex-row lg:items-center lg:justify-between lg:gap-8 lg:py-5")}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <DomainBreadcrumb domain={domain} tone="onDark" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="font-display text-xl font-black leading-tight tracking-tight text-white sm:text-2xl">
              {p.heroTitle}
            </h1>
            <DeliveryPill text={deliveryNote} bg="rgba(255,255,255,0.12)" fg="#FFFFFF" iconColor={p.tertiary} />
          </div>
          <p className="hidden text-sm text-white/75 sm:block">{p.tagline}</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center lg:w-auto lg:flex-1 lg:justify-end">
          <DomainSearchField domain={domain} size="md" tone="onDark" className="lg:max-w-xl" {...search} />
          {actionSlot}
        </div>
      </Enter>
    </section>
  );
}

export function FoodMasthead({ deliveryNote, search }: { deliveryNote: string; search: MastheadSearch }) {
  return <DomainHeroMasthead domain="food" deliveryNote={deliveryNote} search={search} />;
}

/* ------------------------------------------------------------------ */
/* Fashion: tall editorial with photo collage                          */
/* ------------------------------------------------------------------ */

export function FashionMasthead({
  deliveryNote,
  search,
  collage,
  rental,
}: {
  deliveryNote: string;
  search: MastheadSearch;
  collage: Product[];
  rental: { title: string; text: string; active: boolean; onToggle: () => void };
}) {
  const p = DOMAIN_COLOR_SETS.fashion;
  return (
    <section
      className="relative overflow-hidden"
      style={{
        background: `radial-gradient(ellipse 55% 80% at 78% 30%, ${p.secondary}66 0%, transparent 70%), linear-gradient(135deg, ${p.darkSurface} 0%, ${p.primary} 100%)`,
      }}
    >
      <div className={cn(CONTAINER, "grid items-center gap-8 py-7 sm:py-10 md:grid-cols-[1.15fr_1fr] lg:py-12")}>
        <Enter className="flex min-w-0 flex-col gap-4">
          <DomainBreadcrumb domain="fashion" tone="onDark" />
          <span className="text-[11px] font-black uppercase tracking-[0.22em]" style={{ color: p.tertiary }}>
            {p.eyebrow}
          </span>
          <h1 className="font-display text-3xl font-black leading-[1.05] tracking-tight text-white lg:text-[44px]">
            {p.heroTitle}
          </h1>
          <DeliveryPill text={deliveryNote} icon={Truck} bg="rgba(255,255,255,0.12)" fg="#FFFFFF" iconColor={p.tertiary} />
          <DomainSearchField domain="fashion" size="lg" tone="onDark" {...search} />

          <div className="flex flex-col gap-3 rounded-2xl border border-white/20 bg-white/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-wider" style={{ color: p.tertiary }}>
                Occasion Rental
              </span>
              <p className="font-display text-base font-extrabold text-white">{rental.title}</p>
              <p className="text-xs text-white/75">{rental.text}</p>
            </div>
            <button
              type="button"
              aria-pressed={rental.active}
              onClick={rental.onToggle}
              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-black transition hover:opacity-90"
              style={{ backgroundColor: p.tertiary, color: p.tertiaryText }}
            >
              {rental.active ? <Check className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              {rental.active ? "Showing rentable" : "Show rentable outfits"}
            </button>
          </div>
        </Enter>

        {collage.length > 0 && (
          <div className="hidden h-[420px] grid-cols-2 grid-rows-2 gap-3 md:grid lg:h-[480px]">
            {collage.slice(0, 3).map((product, i) => (
              <motion.div
                key={product.id}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.5, ease: "easeOut", delay: 0.1 + i * 0.12 }}
                className={cn("group relative overflow-hidden rounded-3xl bg-white/10", i === 0 && "row-span-2")}
              >
                <ProductArt
                  product={product}
                  fit="cover"
                  priority={i === 0}
                  className="absolute inset-0 h-full w-full transition-transform duration-700 group-hover:scale-105"
                />
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Electronics: navy blueprint grid with service desk                  */
/* ------------------------------------------------------------------ */

export interface ServiceDeskTool {
  icon: string;
  title: string;
  text: string;
}

const iconFor = (name: string) => iconByName(name, Wrench);

export function ServiceDesk({
  tools,
  onToolClick,
  tone,
  className,
}: {
  tools: readonly ServiceDeskTool[];
  onToolClick: (title: string) => void;
  tone: "onDark" | "onLight";
  className?: string;
}) {
  const p = DOMAIN_COLOR_SETS.electronics;
  const dark = tone === "onDark";
  return (
    <div
      className={cn("rounded-2xl border p-4", dark ? "border-white/10 bg-white/[0.04]" : "bg-white", className)}
      style={dark ? undefined : { borderColor: p.cardBorder }}
    >
      <div className="mb-3 flex items-center gap-2">
        <Wrench className="h-4 w-4" style={{ color: p.secondary }} />
        <h2 className={cn("text-xs font-black uppercase tracking-[0.18em]", dark ? "text-white/80" : "")} style={dark ? undefined : { color: p.darkSurface }}>
          Service desk
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {tools.map((tool, i) => {
          const Icon = iconFor(tool.icon);
          return (
            <button
              key={tool.title}
              type="button"
              onClick={() => onToolClick(tool.title)}
              className={cn(
                "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition",
                dark ? "border-white/10 bg-white/[0.06] hover:bg-white/[0.12]" : "hover:shadow-xs",
                i === tools.length - 1 && tools.length % 2 === 1 && "sm:col-span-2"
              )}
              style={dark ? undefined : { borderColor: p.cardBorder, backgroundColor: p.cardBg }}
            >
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
                style={{ backgroundColor: dark ? "rgba(14,165,233,0.15)" : p.primaryTint, color: dark ? p.secondary : p.primary }}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className={cn("block text-xs font-extrabold", dark ? "text-white" : "")} style={dark ? undefined : { color: p.darkSurface }}>
                  {tool.title}
                </span>
                <span className={cn("block truncate text-[11px]", dark ? "text-white/60" : "text-muted")}>{tool.text}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ElectronicsMasthead({
  deliveryNote,
  search,
  onCompare,
  tools,
  onToolClick,
  children,
}: {
  deliveryNote: string;
  search: MastheadSearch;
  onCompare: () => void;
  tools: readonly ServiceDeskTool[];
  onToolClick: (title: string) => void;
  children?: React.ReactNode;
}) {
  const p = DOMAIN_COLOR_SETS.electronics;
  const grid = "rgba(255,255,255,0.04)";
  return (
    <section
      className="relative"
      style={{
        backgroundImage: `linear-gradient(${grid} 1px, transparent 1px), linear-gradient(90deg, ${grid} 1px, transparent 1px), linear-gradient(160deg, ${p.darkSurface} 0%, ${p.darkSurface} 45%, ${p.primaryHover} 100%)`,
        backgroundSize: "28px 28px, 28px 28px, auto",
      }}
    >
      <Enter className={cn(CONTAINER, "grid gap-6 pb-6 pt-5 sm:pt-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,520px)] lg:items-center lg:gap-10")}>
        <div className="flex min-w-0 flex-col gap-3.5">
          <DomainBreadcrumb domain="electronics" tone="onDark" />
          <h1 className="font-display text-2xl font-black leading-tight tracking-tight text-white sm:text-3xl">{p.heroTitle}</h1>
          <DeliveryPill text={deliveryNote} icon={Wrench} bg={`${p.secondary}26`} fg={p.secondaryTint} iconColor={p.secondary} />
          <DomainSearchField domain="electronics" size="md" tone="onDark" {...search} />
          <button
            type="button"
            onClick={onCompare}
            className="inline-flex min-h-10 w-fit cursor-pointer items-center gap-1.5 rounded-xl px-4 text-xs font-black transition hover:opacity-90"
            style={{ backgroundColor: p.tertiary, color: p.tertiaryText }}
          >
            <Sliders className="h-3.5 w-3.5" />
            Compare models
          </button>
        </div>
        <ServiceDesk tools={tools} onToolClick={onToolClick} tone="onDark" className="hidden lg:block" />
      </Enter>
      {children && <div className={CONTAINER}>{children}</div>}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Beauty: light rose gallery                                          */
/* ------------------------------------------------------------------ */

export function BeautyMasthead({
  deliveryNote,
  search,
  children,
}: {
  deliveryNote: string;
  search: MastheadSearch;
  children?: React.ReactNode;
}) {
  const p = DOMAIN_COLOR_SETS.beauty;
  return (
    <section
      className="relative overflow-hidden border-b"
      style={{
        borderColor: p.cardBorder,
        background: `radial-gradient(ellipse 50% 90% at 88% 0%, ${p.tertiary}80 0%, transparent 70%), radial-gradient(ellipse 40% 70% at 0% 100%, ${p.primaryTint} 0%, transparent 70%), linear-gradient(180deg, ${p.softBg} 0%, ${p.canvasBg} 100%)`,
      }}
    >
      <Enter className={cn(CONTAINER, "flex flex-col items-center gap-4 pb-5 pt-6 text-center sm:pt-9")}>
        <DomainBreadcrumb domain="beauty" tone="onLight" />
        <h1 className="font-display text-2xl font-black leading-tight tracking-tight sm:text-4xl" style={{ color: p.darkSurface }}>
          {p.heroTitle}
        </h1>
        <DeliveryPill text={deliveryNote} icon={Truck} bg="#FFFFFF" fg={p.primary} iconColor={p.secondary} />
        <DomainSearchField domain="beauty" size="lg" tone="onLight" className="max-w-2xl text-left" {...search} />
        {children && <div className="mt-2 w-full min-w-0">{children}</div>}
      </Enter>
    </section>
  );
}
