"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Repeat, Tag } from "lucide-react";
import { useShopper } from "@/lib/hooks";
import { DomainCompactHeaderBanner } from "@/components/shared/DomainCompactHeaderBanner";

interface FreshJourneyHeroProps {
  onSearch: (query: string) => void;
  onSelectCategory: (categoryId: string) => void;
  searchQuery: string;
}

export function FreshJourneyHero({
  onSearch,
  onSelectCategory,
  searchQuery,
}: FreshJourneyHeroProps) {
  const { city, area } = useShopper();
  const [localInput, setLocalInput] = useState(searchQuery);

  useEffect(() => {
    setLocalInput(searchQuery);
  }, [searchQuery]);

  return (
    <DomainCompactHeaderBanner
      domain="food"
      deliveryNote={`${city.name}${area ? ` · ${area.area}` : ""}`}
      searchPlaceholder="Filter tomatoes, toned milk, chakki atta, eggs..."
      searchQuery={localInput}
      onSearchChange={setLocalInput}
      onSearchSubmit={(val) => onSearch(val)}
      onClearSearch={() => onSearch("")}
      actionsSlot={
        <>
          <button
            type="button"
            onClick={() => onSelectCategory("food-fresh")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#C5E84F] hover:bg-[#d2f063] px-3 py-2 text-xs font-black text-[#0B3D26] transition cursor-pointer shadow-xs"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Fresh Harvest</span>
          </button>
          <Link
            href="/account/subscriptions"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 px-3 py-2 text-xs font-bold text-white transition"
          >
            <Repeat className="w-3.5 h-3.5 text-[#C5E84F]" />
            <span>Repeat Drops</span>
          </Link>
        </>
      }
    />
  );
}
