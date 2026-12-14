"use client";

import React, { useState } from "react";
import { SlidersHorizontal, ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";

export interface FilterState {
  grade?: string;
  ripeness?: string;
  storage?: string;
  diet?: string;
  allergen?: string;
  stock?: string;
  brand?: string;
}

interface GroceryFilterBarProps {
  filters: FilterState;
  onChangeFilter: (key: keyof FilterState, value: string | undefined) => void;
  sort: string;
  onChangeSort: (sort: string) => void;
  totalProducts: number;
  allProductsCount?: number;
  availableBrands: string[];
}

export function GroceryFilterBar({
  filters,
  onChangeFilter,
  sort,
  onChangeSort,
  totalProducts,
  allProductsCount,
  availableBrands,
}: GroceryFilterBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeCount = Object.values(filters).filter(Boolean).length;

  const SORT_OPTIONS = [
    { value: "featured", label: "Featured" },
    { value: "price_asc", label: "Price: Low to High" },
    { value: "price_desc", label: "Price: High to Low" },
    { value: "rating", label: "Top Rated" },
    { value: "discount", label: "Biggest Discount" },
  ];

  return (
    <>
      <div className="sticky top-[calc(var(--header-h)+8px)] z-20 w-full flex flex-wrap items-center justify-between gap-2 py-2 px-3.5 rounded-xl border border-[#B8DBAD] bg-[#E3F2DD]/95 backdrop-blur-md shadow-2xs">
        {/* Left: Quick Filter Toggles & Mobile Filter Drawer Button */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Main filter drawer toggle (the Food page has no sidebar, so this shows at every size) */}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 min-h-9 text-xs font-bold transition border cursor-pointer",
              activeCount > 0
                ? "bg-[#0B5132] text-white border-[#083D25]"
                : "bg-[#F7FCF5] text-[#17251D] border-[#B8DBAD] hover:border-[#0B5132]/60"
            )}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>All Filters</span>
            {activeCount > 0 && (
              <span className="grid h-4 w-4 place-items-center rounded-full bg-[#C5E84F] text-[10px] font-black text-[#0B3D26]">
                {activeCount}
              </span>
            )}
          </button>

          {/* Quick toggle: Grade A */}
          <button
            type="button"
            onClick={() =>
              onChangeFilter("grade", filters.grade === "A" ? undefined : "A")
            }
            className={cn(
              "rounded-xl px-3 py-1.5 min-h-9 text-xs font-bold transition border cursor-pointer",
              filters.grade === "A"
                ? "bg-[#0B5132] text-white border-[#083D25]"
                : "bg-[#F7FCF5] text-[#17251D] border-[#B8DBAD] hover:border-[#0B5132]/50"
            )}
          >
            Grade A Fresh
          </button>

          {/* Quick toggle: Vegetarian Only */}
          <button
            type="button"
            onClick={() =>
              onChangeFilter("diet", filters.diet === "veg" ? undefined : "veg")
            }
            className={cn(
              "rounded-xl px-3 py-1.5 min-h-9 text-xs font-bold transition border cursor-pointer",
              filters.diet === "veg"
                ? "bg-[#10B981] text-white border-[#083D25]"
                : "bg-[#F7FCF5] text-[#17251D] border-[#B8DBAD] hover:border-[#0B5132]/50"
            )}
          >
            100% Veg
          </button>

          {/* Quick toggle: Chilled Cold-Chain */}
          <button
            type="button"
            onClick={() =>
              onChangeFilter(
                "storage",
                filters.storage === "chilled" ? undefined : "chilled"
              )
            }
            className={cn(
              "rounded-xl px-3 py-1.5 min-h-9 text-xs font-bold transition border cursor-pointer",
              filters.storage === "chilled"
                ? "bg-[#0B5132] text-[#C5E84F] border-[#083D25] font-extrabold"
                : "bg-[#F7FCF5] text-[#17251D] border-[#B8DBAD] hover:border-[#0B5132]/50"
            )}
          >
            Chilled Only
          </button>

          {/* Quick toggle: In Stock */}
          <button
            type="button"
            onClick={() =>
              onChangeFilter("stock", filters.stock === "in" ? undefined : "in")
            }
            className={cn(
              "rounded-xl px-3 py-1.5 min-h-9 text-xs font-bold transition border cursor-pointer hidden sm:inline-flex",
              filters.stock === "in"
                ? "bg-[#0B5132] text-white border-[#083D25]"
                : "bg-[#F7FCF5] text-[#17251D] border-[#B8DBAD] hover:border-[#0B5132]/50"
            )}
          >
            In Stock
          </button>
        </div>

        {/* Right: Single Authoritative Result Count & Sort Selector */}
        <div className="flex items-center gap-3 ml-auto">
          <span className="rounded-full bg-[#EFF7EC] border border-[#B8DBAD] px-2.5 py-1 text-xs text-[#0B5132] font-bold hidden md:inline">
            Showing {totalProducts}
            {allProductsCount !== undefined ? ` of ${allProductsCount}` : ""} stocked
          </span>

          <div className="relative inline-flex items-center">
            <span className="text-xs font-bold text-[#0B5132] mr-1.5 hidden sm:inline">
              Sort:
            </span>
            <select
              value={sort}
              onChange={(e) => onChangeSort(e.target.value)}
              className="appearance-none rounded-xl bg-[#F7FCF5] border border-[#B8DBAD] px-3 py-1.5 pr-8 text-xs font-bold text-[#17251D] focus:border-[#0B5132] outline-none cursor-pointer shadow-2xs"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2.5 w-3.5 h-3.5 text-[#64756A] pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Drawer Overlay for Comprehensive Multi-Faceted Filters */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-end bg-black/40 backdrop-blur-xs transition-opacity"
        >
          <div className="h-full w-full max-w-md bg-white shadow-2xl flex flex-col justify-between overflow-hidden">
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-[#D4E8CD] p-4 bg-[#E4F3DC]/60">
              <div>
                <h3 className="text-base font-display font-extrabold text-[#0B5132]">
                  Filter Groceries
                </h3>
                <p className="text-xs text-[#64756A]">
                  Select grades, ripeness, storage conditions &amp; dietary needs
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-full hover:bg-neutral-100 text-[#17251D] cursor-pointer"
                aria-label="Close filters"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-5 text-xs">
              {/* Freshness Grade */}
              <div className="flex flex-col gap-2">
                <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                  Freshness Grade
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { val: "A", lbl: "Grade A", desc: "Top uniform" },
                    { val: "B", lbl: "Grade B", desc: "Everyday" },
                    { val: "C", lbl: "Grade C", desc: "Culinary" },
                  ].map((g) => (
                    <button
                      key={g.val}
                      type="button"
                      onClick={() =>
                        onChangeFilter(
                          "grade",
                          filters.grade === g.val ? undefined : g.val
                        )
                      }
                      className={cn(
                        "rounded-xl p-2.5 text-center border transition cursor-pointer flex flex-col items-center",
                        filters.grade === g.val
                          ? "bg-[#0B5132] text-white border-[#083D25]"
                          : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D] hover:border-[#0B5132]/50"
                      )}
                    >
                      <span className="font-bold">{g.lbl}</span>
                      <span className="text-[10px] opacity-80">{g.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Ripeness Options */}
              <div className="flex flex-col gap-2">
                <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                  Ripeness (Fruits &amp; Veggies)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { val: "raw", lbl: "Raw (Ripen at home)" },
                    { val: "ready_to_eat", lbl: "Ready to Eat" },
                    { val: "very_ripe", lbl: "Very Ripe (Today)" },
                  ].map((r) => (
                    <button
                      key={r.val}
                      type="button"
                      onClick={() =>
                        onChangeFilter(
                          "ripeness",
                          filters.ripeness === r.val ? undefined : r.val
                        )
                      }
                      className={cn(
                        "rounded-xl p-2.5 text-center border transition cursor-pointer text-xs font-semibold",
                        filters.ripeness === r.val
                          ? "bg-[#0B5132] text-white border-[#083D25]"
                          : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D] hover:border-[#0B5132]/50"
                      )}
                    >
                      {r.lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Storage Condition */}
              <div className="flex flex-col gap-2">
                <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                  Storage Condition
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { val: "ambient", lbl: "Ambient" },
                    { val: "chilled", lbl: "Chilled (0°C–4°C)" },
                    { val: "frozen", lbl: "Frozen" },
                  ].map((s) => (
                    <button
                      key={s.val}
                      type="button"
                      onClick={() =>
                        onChangeFilter(
                          "storage",
                          filters.storage === s.val ? undefined : s.val
                        )
                      }
                      className={cn(
                        "rounded-xl p-2.5 text-center border transition cursor-pointer text-xs font-semibold",
                        filters.storage === s.val
                          ? "bg-[#0B5132] text-white border-[#083D25]"
                          : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D] hover:border-[#0B5132]/50"
                      )}
                    >
                      {s.lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dietary */}
              <div className="flex flex-col gap-2">
                <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                  Dietary Preference
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilter(
                        "diet",
                        filters.diet === "veg" ? undefined : "veg"
                      )
                    }
                    className={cn(
                      "rounded-xl p-2.5 text-center border transition cursor-pointer text-xs font-semibold",
                      filters.diet === "veg"
                        ? "bg-[#10B981] text-white border-[#083D25]"
                        : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D]"
                    )}
                  >
                    100% Vegetarian
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilter(
                        "diet",
                        filters.diet === "egg" ? undefined : "egg"
                      )
                    }
                    className={cn(
                      "rounded-xl p-2.5 text-center border transition cursor-pointer text-xs font-semibold",
                      filters.diet === "egg"
                        ? "bg-[#C5E84F] text-[#0B3D26] border-[#99BC28] font-bold"
                        : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D]"
                    )}
                  >
                    Contains Egg
                  </button>
                </div>
              </div>

              {/* Free From / Allergens */}
              <div className="flex flex-col gap-2">
                <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                  Free From
                </span>
                <div className="flex flex-wrap gap-2">
                  {["Milk", "Gluten (wheat)", "Egg"].map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() =>
                        onChangeFilter(
                          "allergen",
                          filters.allergen === a ? undefined : a
                        )
                      }
                      className={cn(
                        "rounded-xl px-3 py-1.5 border transition cursor-pointer text-xs font-semibold",
                        filters.allergen === a
                          ? "bg-[#0B5132] text-white border-[#083D25]"
                          : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D]"
                      )}
                    >
                      No {a}
                    </button>
                  ))}
                </div>
              </div>

              {/* Brands */}
              {availableBrands.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="font-extrabold text-[#0B5132] uppercase tracking-wider text-[11px]">
                    Brand
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {availableBrands.map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() =>
                          onChangeFilter(
                            "brand",
                            filters.brand === b ? undefined : b
                          )
                        }
                        className={cn(
                          "rounded-xl px-3 py-1.5 border transition cursor-pointer text-xs font-semibold",
                          filters.brand === b
                            ? "bg-[#0B5132] text-white border-[#083D25]"
                            : "bg-[#F4F9F2] border-[#D4E8CD] text-[#17251D]"
                        )}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                  <Link
                    href="/search?department=food"
                    className="self-start text-[11px] font-extrabold text-[#0B5132] hover:underline"
                  >
                    Explore all food brands →
                  </Link>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="border-t border-[#D4E8CD] p-4 bg-[#F4F9F2] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  onChangeFilter("grade", undefined);
                  onChangeFilter("ripeness", undefined);
                  onChangeFilter("storage", undefined);
                  onChangeFilter("diet", undefined);
                  onChangeFilter("allergen", undefined);
                  onChangeFilter("stock", undefined);
                  onChangeFilter("brand", undefined);
                }}
                className="text-xs font-bold text-[#C62828] hover:underline cursor-pointer"
              >
                Reset All
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-xl bg-[#0B5132] hover:bg-[#083D25] text-white px-5 py-2 text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Apply Filters
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

