"use client";

import React, { useState } from "react";
import { ArrowRight, ChevronRight, MapPin, Search, Sparkles, X } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

interface DomainCompactHeaderBannerProps {
  domain: Department;
  badgeText?: string;
  deliveryNote: string;
  headline?: string;
  searchPlaceholder: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: (q: string) => void;
  onClearSearch?: () => void;
  suggestions?: string[];
  onSuggestionPick?: (term: string) => void;
  actionsSlot?: React.ReactNode;
}

/**
 * Edge-to-edge architectural masthead banner anchored seamlessly under DomainStoreHeader.
 * Uses full horizontal width cleanly without boxed card chrome.
 */
export function DomainCompactHeaderBanner({
  domain,
  badgeText,
  deliveryNote,
  headline,
  searchPlaceholder,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  suggestions = [],
  onSuggestionPick,
  actionsSlot,
}: DomainCompactHeaderBannerProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const [focused, setFocused] = useState(false);

  const visibleSuggestions = suggestions
    .filter((t) => !searchQuery.trim() || t.toLowerCase().includes(searchQuery.toLowerCase()))
    .slice(0, 5);

  return (
    <section
      className="relative w-full"
      style={{
        background: `radial-gradient(ellipse 60% 140% at 88% 20%, ${palette.secondary}38 0%, transparent 65%), linear-gradient(115deg, ${palette.darkSurface} 0%, ${palette.primary} 100%)`,
        borderBottom: `3px solid ${palette.secondary}`,
      }}
    >
      <div className="mx-auto w-full max-w-[1680px] px-4 sm:px-6 lg:px-8 py-3 sm:py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Left: Expressive Title & Delivery Promise */}
        <div className="min-w-0 flex flex-col gap-1 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider whitespace-nowrap"
              style={{
                backgroundColor: "rgba(255,255,255,0.14)",
                color: palette.tertiary,
              }}
            >
              <Sparkles className="w-2.5 h-2.5" />
              {badgeText ?? palette.eyebrow}
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white/95 whitespace-nowrap"
              style={{
                backgroundColor: "rgba(255,255,255,0.1)",
                border: "1px solid rgba(255,255,255,0.18)",
              }}
            >
              <MapPin className="w-2.5 h-2.5 shrink-0" style={{ color: palette.tertiary }} />
              <span>{deliveryNote}</span>
            </span>
          </div>
          <h1 className="text-lg sm:text-2xl font-display font-black tracking-tight leading-tight text-white">
            {headline ?? palette.heroTitle}
          </h1>
        </div>

        {/* Center: Live In-Catalog Filter Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit(searchQuery);
          }}
          className="relative flex items-center w-full lg:flex-1 lg:max-w-lg rounded-xl p-1 shadow-xs border"
          style={{
            backgroundColor: palette.cardBg,
            borderColor: palette.secondary,
          }}
        >
          <Search className="w-4 h-4 ml-2.5 shrink-0" style={{ color: palette.primary }} />
          <input
            type="text"
            value={searchQuery}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 180)}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full px-2.5 py-1.5 text-xs sm:text-sm text-ink placeholder:text-neutral-500 bg-transparent outline-none font-medium"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                onClearSearch?.();
              }}
              className="grid h-6 w-6 place-items-center rounded-full hover:bg-black/5 text-neutral-600 cursor-pointer shrink-0"
              aria-label="Clear filter search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-black transition cursor-pointer shrink-0 hover:opacity-90"
            style={{
              backgroundColor: palette.tertiary,
              color: palette.tertiaryText,
            }}
          >
            <span>Filter</span>
            <ArrowRight className="w-3 h-3" />
          </button>

          {focused && visibleSuggestions.length > 0 && (
            <div
              className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-2xl border bg-white p-1.5 shadow-xl"
              style={{ borderColor: palette.cardBorder }}
            >
              <span
                className="block px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
                style={{ color: palette.primary }}
              >
                Quick matches in {palette.shortName}
              </span>
              <div className="flex flex-col">
                {visibleSuggestions.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onMouseDown={() => {
                      onSearchChange(term);
                      onSuggestionPick?.(term);
                    }}
                    className="flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-neutral-100 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Search className="h-3 w-3" style={{ color: palette.primary }} />
                      <span>{term}</span>
                    </span>
                    <ChevronRight className="h-3 w-3 text-neutral-400" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Right: Quick Action Controls */}
        {actionsSlot && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">{actionsSlot}</div>
        )}
      </div>
    </section>
  );
}
