"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronUp, SlidersHorizontal } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import type { FacetGroup } from "./DomainFacetSidebar";
import { cn } from "@/lib/cn";

/**
 * Open "refine" panel above the grid: every facet group laid out side by side
 * as soft pill rows. Collapsible. Used on the Beauty front page.
 */
export function DomainFacetPanel({
  domain,
  groups,
  activeCount,
  onClearAll,
  className,
}: {
  domain: Department;
  groups: FacetGroup[];
  activeCount: number;
  onClearAll: () => void;
  className?: string;
}) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const [open, setOpen] = useState(true);
  const visible = groups.filter((g) => g.options.length > 0);

  return (
    <div className={cn("rounded-3xl border bg-white/80 shadow-2xs", className)} style={{ borderColor: palette.cardBorder }}>
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex cursor-pointer items-center gap-2 text-sm font-display font-black"
          style={{ color: palette.primary }}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>Refine for your skin &amp; hair</span>
          {activeCount > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-black" style={{ backgroundColor: palette.tertiary, color: palette.tertiaryText }}>
              {activeCount}
            </span>
          )}
          <ChevronUp className={cn("h-4 w-4 transition-transform duration-200", !open && "rotate-180")} />
        </button>
        {activeCount > 0 && (
          <button type="button" onClick={onClearAll} className="cursor-pointer text-xs font-bold hover:underline" style={{ color: palette.primary }}>
            Clear all
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 border-t px-4 pb-4 pt-3 md:grid-cols-2 xl:grid-cols-4" style={{ borderColor: palette.cardBorder }}>
              {visible.map((group) => (
                <div key={group.key} className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-[0.14em] text-neutral-500">{group.label}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {group.options.map((opt) => {
                      const isActive = group.activeValue === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => group.onSelect(isActive ? undefined : opt.value)}
                          className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-bold transition hover:-translate-y-px"
                          style={
                            isActive
                              ? { backgroundColor: palette.primary, borderColor: palette.primary, color: "#FFFFFF" }
                              : { backgroundColor: palette.cardBg, borderColor: palette.cardBorder, color: "#2A1829" }
                          }
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {group.footerLink && (
                    <Link href={group.footerLink.href} className="inline-flex items-center gap-1 text-[11px] font-extrabold hover:underline" style={{ color: palette.primary }}>
                      {group.footerLink.label}
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
