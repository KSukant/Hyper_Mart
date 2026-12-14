"use client";

import React from "react";
import { X } from "lucide-react";

export interface DomainFilterPill {
  key: string;
  label: string;
}

interface DomainActiveFilterPillsProps {
  pills: DomainFilterPill[];
  onRemove: (key: string) => void;
  onClearAll: () => void;
  pillClassName?: string;
}

export function DomainActiveFilterPills({
  pills,
  onRemove,
  onClearAll,
  pillClassName = "bg-[#E4F3DC] text-[#0B5132] border-[#D4E8CD]",
}: DomainActiveFilterPillsProps) {
  if (pills.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 py-1">
      <span className="text-xs font-bold text-[#64756A]">Active filters:</span>
      {pills.map((p) => (
        <span
          key={p.key}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${pillClassName}`}
        >
          <span>{p.label}</span>
          <button
            type="button"
            onClick={() => onRemove(p.key)}
            aria-label={`Remove ${p.label} filter`}
            className="grid h-4 w-4 place-items-center rounded-full hover:bg-black/10 transition cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="text-xs font-bold text-rose-700 hover:underline pl-1 cursor-pointer"
      >
        Clear all ({pills.length})
      </button>
    </div>
  );
}

