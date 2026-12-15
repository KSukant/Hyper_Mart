import { getProductById, brandName as getBrandName } from "@/lib/catalog";
import { getPrice } from "@/lib/pricing";

export interface MasterDeal {
  id: string;
  productId: string;
  department: "fashion" | "food" | "beauty" | "electronics";
  categoryLabel: string;
  brandName: string;
  title: string;
  discountPct: number;
  discountText: string;
  price: number;
  mrp: number;
  saveAmount: number;
  rating: number;
  ratingCount: number;
  imageStage: string;
  href: string;
}

export const DEAL_SPOTLIGHT_SLOTS: Array<{
  id: string;
  productId: string;
  department: "fashion" | "food" | "beauty" | "electronics";
  categoryLabel: string;
  imageStage: string;
}> = [
  {
    id: "deal-fashion",
    productId: "p-fash-006",
    department: "fashion",
    categoryLabel: "Fashion",
    imageStage: "/deal-stage-clean-1.webp",
  },
  {
    id: "deal-food",
    productId: "p-food-001",
    department: "food",
    categoryLabel: "Food & Groceries",
    imageStage: "/deal-stage-clean-2.webp",
  },
  {
    id: "deal-beauty",
    productId: "p-beau-003",
    department: "beauty",
    categoryLabel: "Beauty & Personal Care",
    imageStage: "/deal-stage-clean-3.webp",
  },
  {
    id: "deal-electronics",
    productId: "p-elec-004",
    department: "electronics",
    categoryLabel: "Electronics",
    imageStage: "/deal-stage-clean-4.webp",
  },
];

export function buildLiveDeals(cityId = "cbe", isMember = false, now = Date.now()): MasterDeal[] {
  const out: MasterDeal[] = [];
  for (const slot of DEAL_SPOTLIGHT_SLOTS) {
    const p = getProductById(slot.productId);
    if (!p) continue;
    const priceInfo = getPrice(p, cityId, isMember, now);
    const pct =
      priceInfo.mrp > priceInfo.finalPrice
        ? Math.round(((priceInfo.mrp - priceInfo.finalPrice) / priceInfo.mrp) * 100)
        : 0;
    out.push({
      id: slot.id,
      productId: p.id,
      department: slot.department,
      categoryLabel: slot.categoryLabel,
      brandName: getBrandName(p).toUpperCase(),
      title: p.name,
      discountPct: pct,
      discountText: pct > 0 ? `-${pct}%` : "DEAL",
      price: priceInfo.finalPrice,
      mrp: priceInfo.mrp,
      saveAmount: Math.max(0, priceInfo.mrp - priceInfo.finalPrice),
      rating: p.rating,
      ratingCount: p.ratingCount,
      imageStage: slot.imageStage,
      href: `/product/${p.slug}`,
    });
  }
  return out;
}

export interface CategoryFilterItem {
  id: "all" | "food" | "fashion" | "electronics" | "beauty";
  label: string;
}

export const CATEGORY_FILTERS: CategoryFilterItem[] = [
  { id: "all", label: "All" },
  { id: "food", label: "Food & Groceries" },
  { id: "fashion", label: "Fashion" },
  { id: "electronics", label: "Electronics" },
  { id: "beauty", label: "Beauty & Personal Care" },
];
