"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import type { FacetGroup } from "./DomainFacetSidebar";
import { cn } from "@/lib/cn";

/**
 * Row of dropdown filters (one popover per facet group). Used on the Fashion
 * front page so the product grid can use the full page width.
 */
export function DomainFacetDropdownBar({
  domain,
  groups,
  className,
}: {
  domain: Department;
  groups: FacetGroup[];
  className?: string;
}) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const [openKey, setOpenKey] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openKey) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenKey(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenKey(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openKey]);

  return (
    <div ref={ref} className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {groups
        .filter((g) => g.options.length > 0)
        .map((group) => {
          const active = group.options.find((o) => o.value === group.activeValue);
          const isOpen = openKey === group.key;
          return (
            <div key={group.key} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                onClick={() => setOpenKey(isOpen ? null : group.key)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition"
                style={
                  active
                    ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                    : { backgroundColor: "#FFFFFF", borderColor: palette.cardBorder, color: "#1C1917" }
                }
              >
                <span>{active ? `${group.label}: ${active.label}` : group.label}</span>
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", isOpen && "rotate-180")} />
              </button>

              <AnimatePresence>
                {isOpen && (
                  <motion.div
                    role="listbox"
                    aria-label={group.label}
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.15 }}
                    className="absolute left-0 top-full z-40 mt-2 w-60 origin-top-left rounded-2xl border bg-white p-2 shadow-xl"
                    style={{ borderColor: palette.cardBorder }}
                  >
                    <div
                      className={cn(
                        "max-h-72 overflow-y-auto overscroll-contain",
                        group.options.length > 8 ? "grid grid-cols-2 gap-1" : "flex flex-col gap-0.5"
                      )}
                    >
                      {group.options.map((opt) => {
                        const isActive = group.activeValue === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onClick={() => {
                              group.onSelect(isActive ? undefined : opt.value);
                              setOpenKey(null);
                            }}
                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-ink transition hover:bg-neutral-100"
                            style={isActive ? { backgroundColor: palette.primaryTint, color: palette.primary } : undefined}
                          >
                            {opt.swatchHex && (
                              <span className="h-3 w-3 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: opt.swatchHex }} />
                            )}
                            <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                            {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                    {group.activeValue && (
                      <button
                        type="button"
                        onClick={() => {
                          group.onSelect(undefined);
                          setOpenKey(null);
                        }}
                        className="mt-1.5 w-full cursor-pointer rounded-lg border-t px-2.5 pt-2 text-left text-[11px] font-bold hover:underline"
                        style={{ borderColor: palette.cardBorder, color: palette.primary }}
                      >
                        Clear {group.label.toLowerCase()}
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
    </div>
  );
}
