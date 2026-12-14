"use client";

import React from "react";
import Link from "next/link";
import { Heart, Star, Droplet, Snowflake, BadgeCheck, Truck } from "lucide-react";
import type { Product } from "@/types";
import { useShopper, useNow } from "@/lib/hooks";
import { getPrice } from "@/lib/pricing";
import { brandName, getStock } from "@/lib/catalog";
import { getDeliveryPromise } from "@/lib/delivery";
import { useWish } from "@/store";
import { ProductArt } from "@/components/product/ProductArt";
import { AddToCart } from "@/components/product/parts";
import { formatDay, formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export function BeautyProductCard({ product, className }: { product: Product; className?: string }) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const wish = useWish();

  const info = getPrice(product, cityId, isMember, now);
  const stock = getStock(product.id, warehouseId);
  const delivery = getDeliveryPromise(product, area, new Date(now));
  const beautyAttr = product.attrs.department === "beauty" ? product.attrs : null;
  const isWished = wish.ids.includes(product.id);

  const handleWish = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    wish.toggle(product.id);
    toast(isWished ? `Removed from wishlist` : `Saved to wishlist`);
  };

  const deliveryLabel =
    delivery.type === "today"
      ? "Delivers today"
      : delivery.type === "not_serviceable"
      ? "Unavailable"
      : `By ${formatDay(delivery.date!)}`;

  return (
    <article
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-white border border-[#EADDF0] hover:border-[#7E22CE]/45 hover:shadow-card transition-all duration-300",
        className
      )}
    >
      {/* Top Botanical Media Stage */}
      <div className="relative w-full aspect-[4/4.2] bg-[#FAF6FC] overflow-hidden">
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1">
          {info.discountPct > 0 && (
            <span className="rounded-lg bg-[#7E22CE] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-2xs">
              -{info.discountPct}%
            </span>
          )}
          {beautyAttr?.heatSensitive && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 text-[10px] font-bold text-[#1D4ED8]">
              <Snowflake className="w-2.5 h-2.5" />
              Cool Transport
            </span>
          )}
          {beautyAttr?.sampleProductId && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FDF2F8] border border-[#FBCFE8] px-2 py-0.5 text-[10px] font-bold text-[#9D174D]">
              <Droplet className="w-2.5 h-2.5" />
              Mini Available
            </span>
          )}
        </div>

        {/* Wishlist Heart */}
        <button
          type="button"
          onClick={handleWish}
          aria-label={isWished ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
          className="absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-white/95 border border-[#EADDF0] shadow-xs hover:scale-105 transition cursor-pointer"
        >
          <Heart className={cn("w-4 h-4", isWished ? "fill-[#7E22CE] text-[#7E22CE]" : "text-[#57534E]")} />
        </button>

        <Link href={`/product/${product.slug}`} className="block w-full h-full">
          <ProductArt
            product={product}
            className="w-full h-full bg-[#FAF6FC] group-hover:scale-105 transition-transform duration-300"
          />
        </Link>

        {/* Bottom Shade Swatch Pill */}
        {beautyAttr?.shades && beautyAttr.shades.length > 0 && (
          <div className="absolute bottom-2 left-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-white/95 backdrop-blur-xs border border-[#EADDF0] px-2 py-1 shadow-2xs">
            {beautyAttr.shades.slice(0, 5).map((sh) => (
              <span
                key={sh.code}
                title={sh.name}
                className="h-3 w-3 rounded-full border border-black/15"
                style={{ backgroundColor: sh.hex }}
              />
            ))}
            <span className="text-[9px] font-bold text-[#57534E] pl-0.5">
              {beautyAttr.shades.length} shades
            </span>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col justify-between p-3.5 gap-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#7E22CE] truncate">
              {brandName(product)}
            </span>
            {product.ratingCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#2A1829] shrink-0">
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                {product.rating}
              </span>
            )}
          </div>

          <Link
            href={`/product/${product.slug}`}
            className="mt-1 block line-clamp-2 text-sm font-bold leading-snug text-[#2A1829] hover:text-[#7E22CE] transition min-h-[2.4rem]"
          >
            {product.name}
          </Link>

          {/* Key Ingredients & Batch Sourcing */}
          {beautyAttr && (
            <div className="mt-1.5 flex flex-col gap-1">
              {beautyAttr.keyIngredients && beautyAttr.keyIngredients.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {beautyAttr.keyIngredients.slice(0, 2).map((ing) => (
                    <span
                      key={ing}
                      className="rounded-md bg-[#F8F0FC] border border-[#EADDF0] px-1.5 py-0.5 text-[10px] font-semibold text-[#6B21A8]"
                    >
                      {ing}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1 text-[10px] font-bold text-[#075B36]">
                <BadgeCheck className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  Sealed &amp; batch-checked{product.unit ? ` · ${product.unit}` : ""}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Pricing + Delivery + Add to Cart */}
        <div className="pt-2 border-t border-[#F4EDF7] flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-display font-black text-[#2A1829] tabular">
                {formatINR(info.finalPrice)}
              </span>
              {info.discountPct > 0 && (
                <span className="text-xs text-[#78716C] line-through tabular">
                  {formatINR(info.mrp)}
                </span>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#57534E]">
              <Truck className="w-3 h-3 text-[#075B36]" />
              {deliveryLabel}
            </span>
          </div>

          <AddToCart
            product={product}
            stock={stock}
            size="sm"
            className="w-full min-h-[40px] rounded-xl text-xs font-bold"
          />
        </div>
      </div>
    </article>
  );
}

