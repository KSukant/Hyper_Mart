"use client";

import React from "react";
import { X } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";

export interface DomainFilterPill {
  key: string;
  label: string;
}

interface DomainActiveFilterPillsProps {
  domain: Department;
  pills: DomainFilterPill[];
  onRemove: (key: string) => void;
  onClearAll: () => void;
}

/** Removable pills for every active filter, plus "Clear all". */
export function DomainActiveFilterPills({ domain, pills, onRemove, onClearAll }: DomainActiveFilterPillsProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  if (pills.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {pills.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onRemove(p.key)}
          aria-label={`Remove ${p.label} filter`}
          className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border pl-3 pr-2 text-xs font-bold transition hover:shadow-xs"
          style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder, color: palette.primary }}
        >
          <span>{p.label}</span>
          <X className="h-3.5 w-3.5" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="min-h-9 cursor-pointer px-2 text-xs font-bold text-rose-700 hover:underline"
      >
        Clear all
      </button>
    </div>
  );
}
