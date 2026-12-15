"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import type { FacetGroup } from "./DomainFacetSidebar";
import { cn } from "@/lib/cn";

interface DomainFacetDropdownBarProps {
  domain: Department;
  groups: FacetGroup[];
  className?: string;
}

/** Each filter group as a dropdown button in one row (desktop). */
export function DomainFacetDropdownBar({ domain, groups, className }: DomainFacetDropdownBarProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const [openKey, setOpenKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const visibleGroups = groups.filter((g) => g.options.length > 0);

  useEffect(() => {
    if (!openKey) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenKey(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenKey(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openKey]);

  return (
    <div ref={rootRef} className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {visibleGroups.map((group) => {
        const isOpen = openKey === group.key;
        const activeOpt = group.options.find((o) => o.value === group.activeValue);
        return (
          <div key={group.key} className="relative">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-haspopup="listbox"
              onClick={() => setOpenKey(isOpen ? null : group.key)}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition"
              style={
                group.activeValue
                  ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                  : { backgroundColor: "#FFFFFF", borderColor: palette.cardBorder, color: palette.darkSurface }
              }
            >
              <span>{group.label}</span>
              {activeOpt && <span className="max-w-[120px] truncate font-semibold opacity-80">· {activeOpt.label}</span>}
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", isOpen && "rotate-180")} />
            </button>

            {isOpen && (
              <ul
                role="listbox"
                aria-label={group.label}
                className="absolute left-0 top-full z-30 mt-2 max-h-72 min-w-[200px] overflow-y-auto rounded-2xl border bg-white p-1.5 shadow-xl"
                style={{ borderColor: palette.cardBorder }}
              >
                {group.options.map((opt) => {
                  const active = group.activeValue === opt.value;
                  return (
                    <li key={opt.value} role="option" aria-selected={active}>
                      <button
                        type="button"
                        onClick={() => {
                          group.onSelect(active ? undefined : opt.value);
                          setOpenKey(null);
                        }}
                        className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold transition hover:bg-black/[0.04]"
                        style={active ? { color: palette.primary } : { color: palette.darkSurface }}
                      >
                        {opt.swatchHex && (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: opt.swatchHex }} />
                        )}
                        <span className="flex-1">{opt.label}</span>
                        {active && <Check className="h-3.5 w-3.5" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
