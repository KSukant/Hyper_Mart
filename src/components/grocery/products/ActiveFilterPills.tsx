"use client";

import React from "react";
import { X, RotateCcw } from "lucide-react";

export interface ActiveFilter {
  key: string;
  label: string;
  value: string;
}

interface ActiveFilterPillsProps {
  activeFilters: ActiveFilter[];
  onRemove: (key: string, value: string) => void;
  onClearAll: () => void;
}

export function ActiveFilterPills({
  activeFilters,
  onRemove,
  onClearAll,
}: ActiveFilterPillsProps) {
  if (activeFilters.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">

      {activeFilters.map((f) => (
        <button
          key={`${f.key}-${f.value}`}
          type="button"
          onClick={() => onRemove(f.key, f.value)}
          aria-label={`Remove filter ${f.label}`}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#F7FCF5] pl-3 pr-2 text-xs font-bold text-[#0B5132] border border-[#B8DBAD] hover:shadow-xs transition cursor-pointer"
        >
          <span>{f.label}</span>
          <X className="w-3.5 h-3.5" />
        </button>
      ))}

      <button
        type="button"
        onClick={onClearAll}
        className="inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-xs font-bold text-[#C62828] hover:bg-[#FDECEA] transition cursor-pointer"
      >
        <RotateCcw className="w-3 h-3" />
        <span>Clear all</span>
      </button>
    </div>
  );
}

