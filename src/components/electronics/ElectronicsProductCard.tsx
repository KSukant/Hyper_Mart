import React from "react";
import { Link } from "react-router";
import { Heart, Star, ShieldCheck, Wrench, RefreshCw, Sliders, Truck } from "lucide-react";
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

interface ElectronicsProductCardProps {
  product: Product;
  onCompare?: (p: Product) => void;
  fitVerdict?: "great" | "ok" | "not_ideal" | "unknown";
  className?: string;
}

export function ElectronicsProductCard({ product, onCompare, fitVerdict, className }: ElectronicsProductCardProps) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const isWishedSel = useWish((s) => s.ids.includes(product.id));
  const toggleWish = useWish((s) => s.toggle);

  const info = getPrice(product, cityId, isMember, now);
  const stock = getStock(product.id, warehouseId);
  const delivery = getDeliveryPromise(product, area, new Date(now));
  const elecAttr = product.attrs.department === "electronics" ? product.attrs : null;
  const isWished = isWishedSel;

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
      data-domain="electronics"
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#F6FAFF] border border-[#ADC9EB] hover:border-[#1D4E89] shadow-2xs hover:shadow-card transition-all duration-300",
        className
      )}
    >
      {/* Top Precision Hardware Stage */}
      <div className="relative w-full aspect-[4/3.6] bg-white overflow-hidden">
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1">
          {info.discountPct > 0 && (
            <span className="rounded-lg bg-[#F59E0B] px-2 py-0.5 text-[10px] font-black text-[#1E293B] shadow-2xs">
              -{info.discountPct}%
            </span>
          )}
          {elecAttr?.refurbished && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#0F1E36] px-2 py-0.5 text-[10px] font-bold text-[#E0F2FE]">
              <RefreshCw className="w-2.5 h-2.5 text-[#0EA5E9]" />
              Renewed Grade {elecAttr.refurbished.grade}
            </span>
          )}
          {elecAttr?.installation?.fee === 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#E0F2FE] border border-[#0EA5E9]/50 px-2 py-0.5 text-[10px] font-bold text-[#1D4E89]">
              <Wrench className="w-2.5 h-2.5 text-[#0EA5E9]" />
              Free Install
            </span>
          )}
          {fitVerdict && fitVerdict !== "unknown" && (
            <span
              className={cn(
                "rounded-lg px-2 py-0.5 text-[10px] font-extrabold shadow-2xs",
                fitVerdict === "great"
                  ? "bg-emerald-600 text-white"
                  : fitVerdict === "ok"
                  ? "bg-sky-600 text-white"
                  : "bg-amber-100 text-amber-900"
              )}
            >
              {fitVerdict === "great" ? "Great for you" : fitVerdict === "ok" ? "Good fit" : "Not ideal"}
            </span>
          )}
        </div>

        {/* Wishlist + Quick Compare */}
        <div className="absolute top-2.5 right-2.5 z-10 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={handleWish}
            aria-label={isWished ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
            className="grid h-8 w-8 place-items-center rounded-full bg-white/95 border border-[#ADC9EB] shadow-xs hover:scale-105 transition cursor-pointer"
          >
            <Heart className={cn("w-4 h-4", isWished ? "fill-[#1D4E89] text-[#1D4E89]" : "text-[#475569]")} />
          </button>
          {onCompare && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCompare(product);
              }}
              title="Compare specifications"
              aria-label={`Compare ${product.name}`}
              className="grid h-8 w-8 place-items-center rounded-full bg-white/95 border border-[#ADC9EB] text-[#1D4E89] shadow-xs hover:bg-[#D7E6F9] transition cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <Link to={`/product/${product.slug}`} className="block w-full h-full">
          <ProductArt
            product={product}
            className="w-full h-full bg-white group-hover:scale-105 transition-transform duration-300"
          />
        </Link>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col justify-between">
        <div className="p-3.5 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0EA5E9] truncate">
              {brandName(product)}
            </span>
            {product.ratingCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#0F1E36] shrink-0">
                <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                {product.rating}
              </span>
            )}
          </div>

          <Link
            to={`/product/${product.slug}`}
            className="mt-1 block line-clamp-2 text-sm font-bold leading-snug text-[#0F1E36] hover:text-[#1D4E89] transition min-h-[2.4rem]"
          >
            {product.name}
          </Link>

          {elecAttr && (
            <div className="mt-1.5 flex flex-col gap-1.5">
              {elecAttr.specs.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {elecAttr.specs.slice(0, 2).map((s) => (
                    <span
                      key={s.label}
                      className="rounded-md bg-[#E3EEFB] border border-[#ADC9EB] px-1.5 py-0.5 text-[10px] font-bold text-[#1D4E89] truncate max-w-[140px]"
                      title={`${s.label}: ${s.value}`}
                    >
                      {s.value}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-[#475569]">
                <span className="inline-flex items-center gap-1 text-[#1D4E89]">
                  <ShieldCheck className="w-3 h-3 text-[#0EA5E9]" />
                  {elecAttr.warranty.months} Mo Warranty
                </span>
                {elecAttr.exchangeEligible && (
                  <span className="text-[#0EA5E9]">· Exchangeable</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Tinted Price + Delivery + Add to Cart Band */}
        <div className="bg-[#E3EEFB]/85 border-t border-[#ADC9EB] p-3.5 pt-2.5 flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-display font-black text-[#0F1E36] tabular">
                {formatINR(info.finalPrice)}
              </span>
              {info.discountPct > 0 && (
                <span className="text-xs text-[#64748B] line-through tabular">
                  {formatINR(info.mrp)}
                </span>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#1D4E89]">
              <Truck className="w-3 h-3 text-[#0EA5E9]" />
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

