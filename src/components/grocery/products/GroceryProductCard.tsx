import { useShallow } from "zustand/react/shallow";
import React from "react";
import { Link } from "react-router";
import { Plus, Minus, Heart, Star, Sparkles, Scale, Clock, ShieldCheck } from "lucide-react";
import type { Product } from "@/types";
import { useShopper, useNow } from "@/lib/hooks";
import { getPrice } from "@/lib/pricing";
import { getStock } from "@/lib/catalog";
import { getDeliveryPromise } from "@/lib/delivery";
import { useCart, lineKey, useWish } from "@/store";
import { VegBadge } from "../shared/VegBadge";
import { StorageBadge } from "../shared/StorageBadge";
import { GradeBadge } from "../shared/GradeBadge";
import { formatDay } from "@/lib/format";
import { formatWeightGrams } from "@/lib/labels";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export interface GroceryProductCardProps {
  product: Product;
  className?: string;
  /** Load the photo straight away (cards on the first screen). */
  eager?: boolean;
}

export function GroceryProductCard({ product, className, eager = false }: GroceryProductCardProps) {
  const { cityId, warehouseId, isMember, area } = useShopper();
  const now = useNow();
  const cart = useCart(
    useShallow((s) => ({
      add: s.add,
      setQty: s.setQty,
      setWeightGrams: s.setWeightGrams,
      remove: s.remove,
    }))
  );
  const isWishedSel = useWish((s) => s.ids.includes(product.id));
  const toggleWish = useWish((s) => s.toggle);

  const priceInfo = getPrice(product, cityId, isMember, now);
  const stock = getStock(product.id, warehouseId);
  const foodAttr = product.attrs.department === "food" ? product.attrs : null;
  const delivery = getDeliveryPromise(product, area, new Date(now));

  const isOutOfStock = stock.status === "out";
  const isWished = isWishedSel;

  // Cart item key for default variant
  const k = lineKey({ productId: product.id, variantKey: "default" });
  const cartItem = useCart((s) => s.items.find((i) => lineKey(i) === k));
  const byWeight = Boolean(foodAttr?.soldByWeight);
  const inCartQty = cartItem?.qty ?? 0;
  const inCartGrams = byWeight ? (cartItem?.weightGrams ?? (cartItem ? Math.round(cartItem.qty * 1000) : 0)) : 0;

  const handleIncrement = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOutOfStock) return;
    if (byWeight) {
      if (!cartItem) {
        cart.add({
          productId: product.id,
          variantKey: "default",
          qty: 1,
          weightGrams: 500,
          grade: "A",
          ripeness: foodAttr?.ripenessOptions?.[0],
        });
        toast(`Added ${product.name} to cart`);
      } else {
        cart.setWeightGrams(k, inCartGrams + 250);
      }
      return;
    }
    if (inCartQty === 0) {
      cart.add({
        productId: product.id,
        variantKey: "default",
        qty: 1,
        grade: "A",
        ripeness: foodAttr?.ripenessOptions?.[0],
      });
      toast(`Added ${product.name} to cart`);
    } else {
      cart.setQty(k, inCartQty + 1);
    }
  };

  const handleDecrement = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (byWeight) {
      if (inCartGrams <= 250) {
        cart.remove(k);
      } else {
        cart.setWeightGrams(k, inCartGrams - 250);
      }
      return;
    }
    if (inCartQty <= 1) {
      cart.remove(k);
    } else {
      cart.setQty(k, inCartQty - 1);
    }
  };

  const handleToggleWish = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    toggleWish(product.id);
    toast(isWished ? `Removed from wishlist` : `Added to wishlist`);
  };

  const primaryGrade = foodAttr?.grades?.[0]?.grade;

  return (
    <article
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#F7FCF5] border border-[#B8DBAD] hover:border-[#0B5132] shadow-2xs hover:shadow-card transition-all duration-300",
        className
      )}
    >
      {/* Top Media Area */}
      <div className="relative w-full aspect-square bg-white overflow-hidden">
        {/* Top Floating Badges */}
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col gap-1 items-start">
          <div className="flex items-center gap-1.5">
            {foodAttr && <VegBadge type={foodAttr.vegMark} size="md" />}
            {primaryGrade && <GradeBadge grade={primaryGrade} size="sm" />}
          </div>
          {foodAttr?.storage === "chilled" && (
            <StorageBadge storage="chilled" size="sm" className="shadow-2xs" />
          )}
        </div>

        {/* Wishlist Button */}
        <button
          type="button"
          onClick={handleToggleWish}
          className={cn(
            "absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-white/95 shadow-2xs border border-[#B8DBAD] transition hover:scale-105 cursor-pointer",
            isWished ? "text-[#C62828]" : "text-[#64756A] hover:text-[#17251D]"
          )}
          aria-label={isWished ? "Remove from wishlist" : "Add to wishlist"}
        >
          <Heart className={cn("w-4 h-4 stroke-[2]", isWished && "fill-current")} />
        </button>

        {/* Image Link */}
        <Link to={`/product/${product.slug}`} className="block w-full h-full">
          <div className="relative w-full h-full">
            <img src={product.images[0]?.src ?? "/products/food/fresh-tomatoes-1.jpg"} alt={product.name} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} className="absolute inset-0 h-full w-full object-contain p-3 group-hover:scale-105 transition duration-500" decoding="async" />
          </div>
        </Link>

        {/* Sold By Weight Overlay Indicator */}
        {foodAttr?.soldByWeight && (
          <div className="absolute bottom-2.5 left-2.5 z-10 rounded-md bg-[#E3F2DD] px-2 py-0.5 text-[10px] font-extrabold text-[#0B5132] border border-[#B8DBAD] shadow-2xs flex items-center gap-1">
            <Scale className="w-2.5 h-2.5 text-[#10B981]" />
            <span>Sold by weight</span>
          </div>
        )}
      </div>

      {/* Middle Content Area */}
      <div className="flex flex-col flex-1 justify-between">
        <div className="p-3.5 pb-2.5 flex flex-col gap-1.5">
          {/* Rating and Unit */}
          <div className="flex items-center justify-between text-xs text-[#64756A]">
            <span className="font-bold text-[#0B5132]">{product.unit}</span>
            <span className="inline-flex items-center gap-1 font-bold text-[#17251D]">
              <Star className="w-3.5 h-3.5 text-[#F4C52E] fill-[#F4C52E]" />
              <span>{product.rating}</span>
              <span className="text-[#64756A] text-[10px]">({product.ratingCount})</span>
            </span>
          </div>

          {/* Product Title */}
          <Link
            to={`/product/${product.slug}`}
            className="text-sm sm:text-base font-extrabold text-[#17251D] group-hover:text-[#0B5132] transition leading-tight line-clamp-2"
          >
            {product.name}
          </Link>

          {/* Highlights snippet */}
          {product.highlights?.[0] && (
            <p className="text-[11px] text-[#64756A] line-clamp-1 font-medium">
              {product.highlights[0]}
            </p>
          )}
        </div>

        {/* Tinted Pricing & Action Footer Band */}
        <div className="bg-[#E3F2DD]/85 border-t border-[#B8DBAD] p-3.5 pt-2.5 flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-black text-[#0B5132] tabular-nums font-display">
                ₹{priceInfo.finalPrice}
              </span>
              {product.mrp > priceInfo.finalPrice && (
                <span className="text-xs text-[#64756A] line-through tabular-nums">
                  ₹{product.mrp}
                </span>
              )}
              {priceInfo.discountPct > 0 && (
                <span className="rounded-md bg-[#C5E84F] px-1.5 py-0.5 text-[10px] font-black text-[#0B3D26]">
                  {priceInfo.discountPct}% OFF
                </span>
              )}
            </div>

            {product.memberPrice && (
              <div className="flex items-center gap-1 text-[11px] font-bold text-[#0B5132]">
                <Sparkles className="w-3 h-3 text-[#10B981]" />
                <span>
                  Member: <strong>₹{product.memberPrice}</strong>
                </span>
              </div>
            )}
            {(() => {
              const u = (product.unit || "").toLowerCase();
              const m = u.match(/(\d+(?:\.\d+)?)\s*(g|ml|kg|l)\b/);
              if (!m) return null;
              const qtyVal = Number(m[1]);
              const unitName = m[2];
              if (!(qtyVal > 0)) return null;
              if (unitName === "g" || unitName === "ml") {
                const per100 = Math.round((priceInfo.finalPrice / qtyVal) * 100);
                return (
                  <p className="text-[10px] font-semibold text-[#4C6456]">
                    ₹{per100} / 100{unitName}
                  </p>
                );
              }
              const perUnit = Math.round(priceInfo.finalPrice / qtyVal);
              return (
                <p className="text-[10px] font-semibold text-[#4C6456]">
                  ₹{perUnit} / {unitName}
                </p>
              );
            })()}

            <div className="flex items-center gap-1 text-[11px] text-[#4C6456] font-semibold">
              <Clock className="w-3 h-3 text-[#10B981] shrink-0" />
              <span>
                {delivery.type === "today"
                  ? "Slot today"
                  : delivery.type === "not_serviceable"
                  ? "Unavailable"
                  : `Delivery by ${formatDay(delivery.date!)}`}
              </span>
            </div>
          </div>

          {isOutOfStock ? (
            <button
              disabled
              className="w-full rounded-xl bg-neutral-200 py-2 text-xs font-bold text-neutral-500 cursor-not-allowed text-center"
            >
              Out of stock
            </button>
          ) : (byWeight ? inCartGrams > 0 : inCartQty > 0) ? (
            <div className="flex items-center justify-between rounded-xl bg-[#DDF0D6] p-1 border border-[#10B981]/50">
              <button
                type="button"
                onClick={handleDecrement}
                className="grid h-7 w-7 place-items-center rounded-lg bg-white text-[#0B5132] hover:bg-[#0B5132] hover:text-white transition shadow-2xs cursor-pointer"
                aria-label={byWeight ? "Decrease weight by 250 g" : "Decrease quantity"}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-black text-[#0B5132] tabular-nums">
                {byWeight ? formatWeightGrams(inCartGrams) : `${inCartQty} in cart`}
              </span>
              <button
                type="button"
                onClick={handleIncrement}
                className="grid h-7 w-7 place-items-center rounded-lg bg-white text-[#0B5132] hover:bg-[#0B5132] hover:text-white transition shadow-2xs cursor-pointer"
                aria-label={byWeight ? "Increase weight by 250 g" : "Increase quantity"}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleIncrement}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[#0B5132] hover:bg-[#083D25] text-white py-2 text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Add to Cart</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
