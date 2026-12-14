"use client";

import React, { useState } from "react";
import { ArrowRight, ChevronRight, Search, X } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

export interface DomainSearchFieldProps {
  domain: Department;
  placeholder: string;
  value: string;
  onChange: (q: string) => void;
  onSubmit: (q: string) => void;
  onClear?: () => void;
  suggestions?: string[];
  onSuggestionPick?: (term: string) => void;
  /** Button label; defaults to "Search". */
  submitLabel?: string;
  className?: string;
  size?: "md" | "lg";
}

/**
 * The single in-department search field. Filters the catalogue below it
 * (writes the `q` param through the parent's handlers) and offers quick picks.
 */
export function DomainSearchField({
  domain,
  placeholder,
  value,
  onChange,
  onSubmit,
  onClear,
  suggestions = [],
  onSuggestionPick,
  submitLabel = "Search",
  className,
  size = "md",
}: DomainSearchFieldProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const [focused, setFocused] = useState(false);

  const visible = suggestions
    .filter((t) => !value.trim() || t.toLowerCase().includes(value.toLowerCase()))
    .slice(0, 5);

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value);
      }}
      className={cn(
        "relative flex w-full items-center rounded-2xl border bg-white p-1 shadow-sm transition focus-within:shadow-md",
        className
      )}
      style={{ borderColor: palette.cardBorder }}
    >
      <Search className="ml-3 h-4 w-4 shrink-0" style={{ color: palette.primary }} />
      <input
        type="search"
        aria-label={`Search in ${palette.name}`}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 160)}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          "w-full bg-transparent px-2.5 font-medium text-ink outline-none placeholder:text-neutral-500 [&::-webkit-search-cancel-button]:hidden",
          size === "lg" ? "py-2.5 text-sm sm:text-base" : "py-2 text-sm"
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            onClear?.();
          }}
          className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full text-neutral-600 hover:bg-black/5"
          aria-label="Clear search"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="submit"
        className={cn(
          "inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-xl font-black transition hover:opacity-90",
          size === "lg" ? "px-4 py-2.5 text-sm" : "px-3.5 py-2 text-xs"
        )}
        style={{ backgroundColor: palette.primary, color: "#FFFFFF" }}
      >
        <span>{submitLabel}</span>
        <ArrowRight className="h-3.5 w-3.5" />
      </button>

      {focused && visible.length > 0 && (
        <div
          className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-2xl border bg-white p-1.5 text-left shadow-xl"
          style={{ borderColor: palette.cardBorder }}
        >
          <span
            className="block px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
            style={{ color: palette.primary }}
          >
            Popular in {palette.shortName}
          </span>
          {visible.map((term) => (
            <button
              key={term}
              type="button"
              onMouseDown={() => {
                onChange(term);
                onSuggestionPick?.(term);
              }}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-ink hover:bg-neutral-100"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3 w-3" style={{ color: palette.primary }} />
                {term}
              </span>
              <ChevronRight className="h-3 w-3 text-neutral-400" />
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
