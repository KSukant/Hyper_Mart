"use client";

import React from "react";
import Link from "next/link";
import { Sparkles, ArrowRight, Star, Truck } from "lucide-react";
import type { Department, Product } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { useShopper, useNow } from "@/lib/hooks";
import { getPrice } from "@/lib/pricing";
import { brandName, getStock } from "@/lib/catalog";
import { getDeliveryPromise } from "@/lib/delivery";
import { ProductArt } from "@/components/product/ProductArt";
import { AddToCart } from "@/components/product/parts";
import { formatDay, formatINR } from "@/lib/format";

interface DomainQuickPicksRowProps {
  domain: Exclude<Department, "food">;
  title: string;
  subtitle: string;
  ctaLabel?: string;
  onActionClick?: () => void;
  products: Product[];
}

export function DomainQuickPicksRow({
  domain,
  title,
  subtitle,
  ctaLabel,
  onActionClick,
  products,
}: DomainQuickPicksRowProps) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const palette = DOMAIN_COLOR_SETS[domain];

  const featured = products.slice(0, 4);
  if (featured.length === 0) return null;

  return (
    <section
      id="highlights"
      className="w-full rounded-2xl border p-4 sm:p-5 shadow-xs space-y-3.5"
      style={{
        backgroundColor: palette.primaryTint,
        borderColor: palette.cardBorder,
      }}
    >
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3"
        style={{ borderColor: palette.cardBorder }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="grid h-8 w-8 place-items-center rounded-xl shrink-0 shadow-2xs"
            style={{
              backgroundColor: palette.primary,
              color: palette.tertiary,
            }}
          >
            <Sparkles className="w-4 h-4" />
          </span>
          <div>
            <h2
              className="text-base sm:text-lg font-display font-black leading-tight"
              style={{ color: palette.primary }}
            >
              {title}
            </h2>
            <p className="text-xs text-neutral-600 font-medium">{subtitle}</p>
          </div>
        </div>

        {ctaLabel && onActionClick && (
          <button
            type="button"
            onClick={onActionClick}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold transition cursor-pointer self-start sm:self-auto shadow-2xs"
            style={{
              backgroundColor: palette.tertiaryTint,
              color: palette.tertiaryText,
              border: `1px solid ${palette.tertiary}`,
            }}
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {featured.map((product) => {
          const info = getPrice(product, cityId, isMember, now);
          const stock = getStock(product.id, warehouseId);
          const delivery = getDeliveryPromise(product, area, new Date(now));
          const delivLabel =
            delivery.type === "today"
              ? "Today"
              : delivery.type === "not_serviceable"
              ? "Unavailable"
              : `By ${formatDay(delivery.date!)}`;

          return (
            <div
              key={product.id}
              data-domain={domain}
              className="flex flex-col justify-between gap-2.5 rounded-xl bg-white p-3 border shadow-2xs transition hover:shadow-sm"
              style={{ borderColor: palette.cardBorder }}
            >
              <div className="flex items-center gap-3">
                <Link
                  href={`/product/${product.slug}`}
                  className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-white"
                  style={{ borderColor: palette.cardBorder }}
                >
                  <ProductArt product={product} className="w-full h-full" />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className="text-[10px] font-extrabold uppercase tracking-wider truncate"
                      style={{ color: palette.secondary }}
                    >
                      {brandName(product)}
                    </span>
                    {product.ratingCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-neutral-800 shrink-0">
                        <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                        {product.rating}
                      </span>
                    )}
                  </div>
                  <Link
                    href={`/product/${product.slug}`}
                    className="block text-xs font-bold text-neutral-900 hover:underline line-clamp-2 mt-0.5 leading-snug"
                  >
                    {product.name}
                  </Link>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="text-sm font-black text-neutral-900 tabular">
                      {formatINR(info.finalPrice)}
                    </span>
                    {info.discountPct > 0 && (
                      <span
                        className="rounded px-1.5 py-0.2 text-[9px] font-black"
                        style={{
                          backgroundColor: palette.tertiaryTint,
                          color: palette.tertiaryText,
                        }}
                      >
                        -{info.discountPct}%
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-neutral-100">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-neutral-600 shrink-0">
                  <Truck className="w-3 h-3" style={{ color: palette.secondary }} />
                  {delivLabel}
                </span>
                <AddToCart product={product} stock={stock} size="sm" className="!w-auto px-3 min-h-[34px] h-8 text-[11px]" />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

