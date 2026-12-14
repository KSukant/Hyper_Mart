import type { Product, CartItem, Department, ID } from "@/types";

export type ProductDomain =
  | "grocery_fresh"
  | "packaged_food"
  | "fashion"
  | "beauty"
  | "electronics"
  | "home_heavy";

export interface DomainTheme {
  id: ProductDomain;
  name: string;
  label: string;
  badgeTone: "green" | "lime" | "purple" | "rose" | "blue" | "amber";
  primaryColor: string;
  primary: string;
  primaryHover: string;
  primaryLight: string;
  tint: string;
  soft: string;
  primaryText: string;
  tintBg: string;
  accentColor: string;
  accent: string;
  cardBorder: string;
  border: string;
  accentText: string;
}

export const DOMAIN_THEMES: Record<ProductDomain, DomainTheme> = {
  grocery_fresh: {
    id: "grocery_fresh",
    name: "Grocery & Fresh Food",
    label: "Grocery & Fresh Food",
    badgeTone: "green",
    primaryColor: "#075B36",
    primary: "#075B36",
    primaryHover: "#06472C",
    primaryLight: "#EAF5E5",
    tint: "#EAF5E5",
    soft: "#FAFDF8",
    primaryText: "#FFFFFF",
    tintBg: "#EAF5E5",
    accentColor: "#C5EA42",
    accent: "#C5EA42",
    cardBorder: "#DFE9DC",
    border: "#DFE9DC",
    accentText: "#075B36",
  },
  packaged_food: {
    id: "packaged_food",
    name: "Food & Beverage",
    label: "Food & Beverage",
    badgeTone: "green",
    primaryColor: "#075B36",
    primary: "#075B36",
    primaryHover: "#06472C",
    primaryLight: "#EAF5E5",
    tint: "#EAF5E5",
    soft: "#FAFDF8",
    primaryText: "#FFFFFF",
    tintBg: "#EAF5E5",
    accentColor: "#C5EA42",
    accent: "#C5EA42",
    cardBorder: "#DFE9DC",
    border: "#DFE9DC",
    accentText: "#075B36",
  },
  fashion: {
    id: "fashion",
    name: "Fashion & Apparel",
    label: "Fashion & Apparel",
    badgeTone: "rose",
    primaryColor: "#9D2449",
    primary: "#9D2449",
    primaryHover: "#821C3B",
    primaryLight: "#FCEEF2",
    tint: "#FCEEF2",
    soft: "#FDFBF7",
    primaryText: "#FFFFFF",
    tintBg: "#FCEEF2",
    accentColor: "#F5D0DC",
    accent: "#F5D0DC",
    cardBorder: "#EDE0DC",
    border: "#EDE0DC",
    accentText: "#9D2449",
  },
  beauty: {
    id: "beauty",
    name: "Beauty & Personal Care",
    label: "Beauty & Personal Care",
    badgeTone: "purple",
    primaryColor: "#7E22CE",
    primary: "#7E22CE",
    primaryHover: "#6B21A8",
    primaryLight: "#F3E8FF",
    tint: "#F3E8FF",
    soft: "#FCF8FC",
    primaryText: "#FFFFFF",
    tintBg: "#F3E8FF",
    accentColor: "#E9D5FF",
    accent: "#E9D5FF",
    cardBorder: "#EADDF0",
    border: "#EADDF0",
    accentText: "#7E22CE",
  },
  electronics: {
    id: "electronics",
    name: "Electronics & Appliances",
    label: "Electronics & Appliances",
    badgeTone: "blue",
    primaryColor: "#1D4ED8",
    primary: "#1D4ED8",
    primaryHover: "#1E40AF",
    primaryLight: "#EFF6FF",
    tint: "#EFF6FF",
    soft: "#F7FAFC",
    primaryText: "#FFFFFF",
    tintBg: "#EFF6FF",
    accentColor: "#BFDBFE",
    accent: "#BFDBFE",
    cardBorder: "#DDE6F0",
    border: "#DDE6F0",
    accentText: "#1D4ED8",
  },
  home_heavy: {
    id: "home_heavy",
    name: "Home, Appliances & Living",
    label: "Home, Appliances & Living",
    badgeTone: "blue",
    primaryColor: "#1D4ED8",
    primary: "#1D4ED8",
    primaryHover: "#1E40AF",
    primaryLight: "#EFF6FF",
    tint: "#EFF6FF",
    soft: "#F7FAFC",
    primaryText: "#FFFFFF",
    tintBg: "#EFF6FF",
    accentColor: "#BFDBFE",
    accent: "#BFDBFE",
    cardBorder: "#DDE6F0",
    border: "#DDE6F0",
    accentText: "#1D4ED8",
  },
};

export function getProductDomain(p: Product): ProductDomain {
  if (p.department === "food") {
    if (
      p.attrs.department === "food" &&
      (p.attrs.soldByWeight || p.categoryId.includes("fresh") || p.attrs.ripenessOptions)
    ) {
      return "grocery_fresh";
    }
    return "packaged_food";
  }
  if (p.department === "fashion") return "fashion";
  if (p.department === "beauty") return "beauty";
  if (p.department === "electronics") {
    if (
      p.handling.includes("heavy") ||
      p.handling.includes("two_person") ||
      p.categoryId.includes("appliances") ||
      p.categoryId.includes("tv") ||
      (p.attrs.department === "electronics" &&
        p.attrs.productDimensionsCm &&
        p.attrs.productDimensionsCm.h > 100)
    ) {
      return "home_heavy";
    }
    return "electronics";
  }
  return "packaged_food";
}

export interface HomeFitDetails {
  door: string;
  passage: string;
  floor: string;
  lift: string;
  room: string;
  installation: string;
  team: string;
}

export interface PdpSelection {
  grade?: "A" | "B" | "C";
  ripeness?: "raw" | "ready_to_eat" | "very_ripe";
  kg?: number;
  substitution?: "ask" | "skip" | "similar";
  subscription?: CartItem["subscription"];
  colour?: string;
  size?: string;
  shade?: string;
  config?: string;
  configuration?: string;
  packSize?: string;
  useCase?: string;
  homeFit?: HomeFitDetails;
  compatibilityConfirmed?: boolean;
  deliveryDate?: string;
  timeSlot?: string;
  coldChainFee?: number;
}
