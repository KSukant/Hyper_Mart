"use client";

import React from "react";
import Link from "next/link";
import { Heart, Star, Sparkles, Shirt, Truck } from "lucide-react";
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

export function FashionProductCard({ product, className }: { product: Product; className?: string }) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const wish = useWish();

  const info = getPrice(product, cityId, isMember, now);
  const stock = getStock(product.id, warehouseId);
  const delivery = getDeliveryPromise(product, area, new Date(now));
  const fashionAttr = product.attrs.department === "fashion" ? product.attrs : null;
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

  const isClearance = fashionAttr?.clearance || product.tags.includes("clearance");

  return (
    <article
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-white border border-[#EDE3DF] hover:border-[#9D2449]/45 hover:shadow-card transition-all duration-300",
        className
      )}
    >
      {/* Top Studio Image Stage */}
      <div className="relative w-full aspect-[4/4.3] bg-[#FAF6F4] overflow-hidden">
        {/* Top-left editorial badges */}
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1">
          {info.discountPct > 0 && (
            <span className="rounded-lg bg-[#9D2449] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-2xs">
              -{info.discountPct}%
            </span>
          )}
          {fashionAttr?.rentable && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FFF8E6] border border-[#F2D58A] px-2 py-0.5 text-[10px] font-bold text-[#8A5A00]">
              <Sparkles className="w-2.5 h-2.5" />
              Rent {formatINR(fashionAttr.rentable.perDay)}/d
            </span>
          )}
          {isClearance && (
            <span className="rounded-lg bg-[#1C1917] px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]">
              Clearance
            </span>
          )}
        </div>

        {/* Wishlist Heart */}
        <button
          type="button"
          onClick={handleWish}
          aria-label={isWished ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
          className="absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-white/95 border border-[#EDE3DF] shadow-xs hover:scale-105 transition cursor-pointer"
        >
          <Heart className={cn("w-4 h-4", isWished ? "fill-[#9D2449] text-[#9D2449]" : "text-[#57534E]")} />
        </button>

        <Link href={`/product/${product.slug}`} className="block w-full h-full">
          <ProductArt
            product={product}
            className="w-full h-full bg-[#FAF6F4] group-hover:scale-105 transition-transform duration-300"
          />
        </Link>

        {/* Bottom-left Colour Swatch Pill Overlay */}
        {fashionAttr && fashionAttr.colours.length > 0 && (
          <div className="absolute bottom-2 left-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-white/95 backdrop-blur-xs border border-[#EDE3DF] px-2 py-1 shadow-2xs">
            {fashionAttr.colours.slice(0, 4).map((c) => (
              <span
                key={c.name}
                title={c.name}
                className="h-3 w-3 rounded-full border border-black/15"
                style={{ backgroundColor: c.hex }}
              />
            ))}
            {fashionAttr.colours.length > 4 && (
              <span className="text-[9px] font-bold text-[#57534E]">+{fashionAttr.colours.length - 4}</span>
            )}
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col justify-between p-3.5 gap-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#9D2449] truncate">
              {brandName(product)}
            </span>
            {product.ratingCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#1C1917] shrink-0">
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                {product.rating}
              </span>
            )}
          </div>

          <Link
            href={`/product/${product.slug}`}
            className="mt-1 block line-clamp-2 text-sm font-bold leading-snug text-[#1C1917] hover:text-[#9D2449] transition min-h-[2.4rem]"
          >
            {product.name}
          </Link>

          {/* Fashion Fit, Fabric & Sizes Row */}
          {fashionAttr && (
            <div className="mt-1.5 flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-[11px] text-[#57534E] font-medium truncate">
                <Shirt className="w-3 h-3 text-[#9D2449] shrink-0" />
                <span className="truncate">
                  {fashionAttr.fit} fit · {fashionAttr.fabric.split(",")[0]}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {fashionAttr.sizes.slice(0, 4).map((sz) => (
                  <span
                    key={sz}
                    className="rounded border border-[#EDE3DF] bg-[#FAF6F4] px-1.5 py-0.5 text-[10px] font-semibold text-[#44403C]"
                  >
                    {sz}
                  </span>
                ))}
                {fashionAttr.sizes.length > 4 && (
                  <span className="text-[10px] font-semibold text-[#78716C]">+{fashionAttr.sizes.length - 4}</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Pricing + Delivery + Add to Cart */}
        <div className="pt-2 border-t border-[#F4ECE9] flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-display font-black text-[#1C1917] tabular">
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

