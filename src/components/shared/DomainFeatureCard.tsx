"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

export interface DomainFeatureCardData {
  badge: string;
  title: string;
  text: string;
  ctaLabel: string;
  ctaHref?: string;
  onCtaClick?: () => void;
}

interface DomainFeatureCardProps extends DomainFeatureCardData {
  domain: Department;
  className?: string;
}

/** One promo card (trade-in, subscription, routine) on the department's dark surface. */
export function DomainFeatureCard({
  domain,
  badge,
  title,
  text,
  ctaLabel,
  ctaHref,
  onCtaClick,
  className,
}: DomainFeatureCardProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const ctaClass =
    "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-black transition hover:opacity-90";
  const ctaStyle = { backgroundColor: palette.tertiary, color: palette.tertiaryText };

  return (
    <div
      className={cn("relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl p-5 text-white", className)}
      style={{ background: `linear-gradient(150deg, ${palette.darkSurface} 0%, ${palette.primaryHover} 100%)` }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-30 blur-2xl"
        style={{ backgroundColor: palette.tertiary }}
      />
      <div className="relative">
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
          style={{ backgroundColor: "rgba(255,255,255,0.12)", color: palette.tertiary }}
        >
          <Sparkles className="h-3 w-3" />
          {badge}
        </span>
        <h3 className="mt-2.5 font-display text-base font-extrabold">{title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-white/80">{text}</p>
      </div>
      {ctaHref ? (
        <Link href={ctaHref} className={cn(ctaClass, "relative")} style={ctaStyle}>
          <span>{ctaLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      ) : (
        <button type="button" onClick={onCtaClick} className={cn(ctaClass, "relative cursor-pointer")} style={ctaStyle}>
          <span>{ctaLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
