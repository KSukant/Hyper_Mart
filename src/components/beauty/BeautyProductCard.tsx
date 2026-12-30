import React from "react";
import { Link } from "react-router";
import { Heart, Star, Droplet, Snowflake, BadgeCheck, Truck } from "lucide-react";
import type { Product } from "@/types";
import { useShopper, useNow } from "@/lib/hooks";
import { getPrice } from "@/lib/pricing";
import { brandName, getStock } from "@/lib/catalog";
import { getDeliveryPromise } from "@/lib/delivery";
import { useWish } from "@/store";
import { useMeProfileStore } from "@/lib/api/batch4";
import { ProductArt } from "@/components/product/ProductArt";
import { AddToCart } from "@/components/product/parts";
import { formatDay, formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export function BeautyProductCard({ product, className }: { product: Product; className?: string }) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const isWishedSel = useWish((s) => s.ids.includes(product.id));
  const toggleWish = useWish((s) => s.toggle);

  const info = getPrice(product, cityId, isMember, now);
  const stock = getStock(product.id, warehouseId);
  const delivery = getDeliveryPromise(product, area, new Date(now));
  const beautyAttr = product.attrs.department === "beauty" ? product.attrs : null;
  const isWished = isWishedSel;
  const skinType = useMeProfileStore((s) => s.profile?.beauty?.skin_type);
  const skinMatch =
    Boolean(skinType) &&
    Boolean(beautyAttr?.skinTypes?.some((s) => s.toLowerCase() === skinType?.toLowerCase()));

  const handleWish = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    toggleWish(product.id);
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
      data-domain="beauty"
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#FFF7FA] border border-[#ECB5C7] hover:border-[#9C2F55] shadow-2xs hover:shadow-card transition-all duration-300",
        className
      )}
    >
      {/* Top Botanical Media Stage */}
      <div className="relative w-full aspect-[4/4.2] bg-white overflow-hidden">
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1">
          {info.discountPct > 0 && (
            <span className="rounded-lg bg-[#9C2F55] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-2xs">
              -{info.discountPct}%
            </span>
          )}
          {beautyAttr?.heatSensitive && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FFF1EB] border border-[#F3B7A0] px-2 py-0.5 text-[10px] font-bold text-[#4F182C]">
              <Snowflake className="w-2.5 h-2.5 text-[#D95F76]" />
              Cool Transport
            </span>
          )}
          {beautyAttr?.sampleProductId && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FDE8EC] border border-[#ECB5C7] px-2 py-0.5 text-[10px] font-bold text-[#9C2F55]">
              <Droplet className="w-2.5 h-2.5 text-[#D95F76]" />
              Mini Available
            </span>
          )}
          {skinMatch && skinType && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#9C2F55] px-2 py-0.5 text-[10px] font-bold text-white shadow-2xs">
              Suited to {skinType}
            </span>
          )}
        </div>

        {/* Wishlist Heart */}
        <button
          type="button"
          onClick={handleWish}
          aria-label={isWished ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
          className="absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-white/95 border border-[#ECB5C7] shadow-xs hover:scale-105 transition cursor-pointer"
        >
          <Heart className={cn("w-4 h-4", isWished ? "fill-[#9C2F55] text-[#9C2F55]" : "text-[#57534E]")} />
        </button>

        <Link to={`/product/${product.slug}`} className="block w-full h-full">
          <ProductArt
            product={product}
            className="w-full h-full bg-white group-hover:scale-105 transition-transform duration-300"
          />
        </Link>

        {/* Bottom Shade Swatch Pill */}
        {beautyAttr?.shades && beautyAttr.shades.length > 0 && (
          <div className="absolute bottom-2.5 left-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-[#FFF7FA]/95 border border-[#ECB5C7] px-2 py-1 shadow-2xs">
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
      <div className="flex flex-1 flex-col justify-between">
        <div className="p-3.5 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#D95F76] truncate">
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
            to={`/product/${product.slug}`}
            className="mt-1 block line-clamp-2 text-sm font-bold leading-snug text-[#2A1829] hover:text-[#9C2F55] transition min-h-[2.4rem]"
          >
            {product.name}
          </Link>

          {beautyAttr && (
            <div className="mt-1.5 flex flex-col gap-1">
              {beautyAttr.keyIngredients && beautyAttr.keyIngredients.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {beautyAttr.keyIngredients.slice(0, 2).map((ing) => (
                    <span
                      key={ing}
                      className="rounded-md bg-[#FFF1EB] border border-[#F3B7A0] px-1.5 py-0.5 text-[10px] font-bold text-[#4F182C]"
                    >
                      {ing}
                    </span>
                  ))}
                </div>
              )}
              {product.beautyBatchInfo?.sealChecked ? (
                <div className="flex items-center gap-1 text-[10px] font-bold text-[#9C2F55]">
                  <BadgeCheck className="w-3 h-3 shrink-0 text-[#D95F76]" />
                  <span className="truncate">
                    Sealed &amp; batch-checked{product.unit ? ` · ${product.unit}` : ""}
                  </span>
                </div>
              ) : product.unit ? (
                <div className="text-[10px] font-semibold text-[#6F384B] truncate">
                  {product.unit}
                </div>
              ) : null}
              {product.beauty?.usesPerPack && product.beauty.usesPerPack > 0 ? (
                <div className="inline-flex items-center gap-1.5 text-[10px] font-bold text-[#4F182C]">
                  <span className="rounded-md bg-white border border-[#ECB5C7] px-1.5 py-0.5">
                    ~{formatINR(Math.max(1, Math.round(info.finalPrice / product.beauty.usesPerPack)))}/use
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Tinted Pricing + Delivery + Add to Cart Band */}
        <div className="bg-[#FCE3EC]/85 border-t border-[#ECB5C7] p-3.5 pt-2.5 flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-display font-black text-[#3D1221] tabular">
                {formatINR(info.finalPrice)}
              </span>
              {info.discountPct > 0 && (
                <span className="text-xs text-[#78716C] line-through tabular">
                  {formatINR(info.mrp)}
                </span>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#4F182C]">
              <Truck className="w-3 h-3 text-[#D95F76]" />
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

