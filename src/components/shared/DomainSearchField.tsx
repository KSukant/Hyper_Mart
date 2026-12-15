"use client";

import React from "react";
import { ArrowRight, Search, X } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

export interface DomainSearchFieldProps {
  domain: Department;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onClear?: () => void;
  placeholder: string;
  suggestions?: string[];
  onSuggestionPick?: (term: string) => void;
  size?: "md" | "lg";
  /** Colour of the surface the suggestion chips sit on. */
  tone?: "onDark" | "onLight";
  className?: string;
}

/** Search input with clear and submit buttons and optional suggestion chips. */
export function DomainSearchField({
  domain,
  value,
  onChange,
  onSubmit,
  onClear,
  placeholder,
  suggestions = [],
  onSuggestionPick,
  size = "md",
  tone = "onDark",
  className,
}: DomainSearchFieldProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const lg = size === "lg";

  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-2", className)}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value);
        }}
        className={cn(
          "flex w-full items-center rounded-2xl border bg-white shadow-xs",
          lg ? "p-1.5" : "p-1"
        )}
        style={{ borderColor: palette.cardBorder }}
      >
        <Search
          aria-hidden
          className={cn("shrink-0", lg ? "ml-3 h-5 w-5" : "ml-2.5 h-4 w-4")}
          style={{ color: palette.primary }}
        />
        <input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={`Search ${palette.shortName}`}
          className={cn(
            "w-full min-w-0 bg-transparent px-2.5 font-medium text-ink outline-none placeholder:text-neutral-500 [&::-webkit-search-cancel-button]:hidden",
            lg ? "py-2.5 text-sm sm:text-base" : "py-2 text-sm"
          )}
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              onClear?.();
            }}
            aria-label="Clear search"
            className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full text-neutral-600 hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="submit"
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl font-black transition hover:opacity-90",
            lg ? "min-h-11 px-5 text-sm" : "min-h-9 px-4 text-xs"
          )}
          style={{ backgroundColor: palette.primary, color: "#FFFFFF" }}
        >
          <span>Search</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </form>

      {suggestions.length > 0 && onSuggestionPick && (
        <div className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
          <span
            className={cn(
              "shrink-0 text-[11px] font-bold uppercase tracking-wider",
              tone === "onDark" ? "text-white/60" : ""
            )}
            style={tone === "onDark" ? undefined : { color: palette.secondary }}
          >
            Try
          </span>
          {suggestions.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                onChange(term);
                onSuggestionPick(term);
              }}
              className={cn(
                "inline-flex min-h-9 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition",
                tone === "onDark"
                  ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
                  : "bg-white/70 hover:bg-white"
              )}
              style={tone === "onDark" ? undefined : { borderColor: palette.cardBorder, color: palette.darkSurface }}
            >
              {term}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
