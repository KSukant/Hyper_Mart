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
  secondaryColor: string;
  secondaryTint: string;
  tertiaryColor: string;
  tertiaryTint: string;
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
    primaryColor: "#0B5132",
    primary: "#0B5132",
    primaryHover: "#083D25",
    primaryLight: "#E4F3DC",
    secondaryColor: "#10B981",
    secondaryTint: "#D1FAE5",
    tertiaryColor: "#C5E84F",
    tertiaryTint: "#ECF7BE",
    tint: "#E4F3DC",
    soft: "#F4F9F2",
    primaryText: "#FFFFFF",
    tintBg: "#E4F3DC",
    accentColor: "#C5E84F",
    accent: "#C5E84F",
    cardBorder: "#D4E8CD",
    border: "#D4E8CD",
    accentText: "#0B3D26",
  },
  packaged_food: {
    id: "packaged_food",
    name: "Food & Beverage",
    label: "Food & Beverage",
    badgeTone: "green",
    primaryColor: "#0B5132",
    primary: "#0B5132",
    primaryHover: "#083D25",
    primaryLight: "#E4F3DC",
    secondaryColor: "#10B981",
    secondaryTint: "#D1FAE5",
    tertiaryColor: "#C5E84F",
    tertiaryTint: "#ECF7BE",
    tint: "#E4F3DC",
    soft: "#F4F9F2",
    primaryText: "#FFFFFF",
    tintBg: "#E4F3DC",
    accentColor: "#C5E84F",
    accent: "#C5E84F",
    cardBorder: "#D4E8CD",
    border: "#D4E8CD",
    accentText: "#0B3D26",
  },
  fashion: {
    id: "fashion",
    name: "Fashion & Apparel",
    label: "Fashion & Apparel",
    badgeTone: "purple",
    primaryColor: "#6B2E5F",
    primary: "#6B2E5F",
    primaryHover: "#532149",
    primaryLight: "#F6EAF3",
    secondaryColor: "#9C528B",
    secondaryTint: "#F3E6F0",
    tertiaryColor: "#D99B26",
    tertiaryTint: "#FDF4E3",
    tint: "#F6EAF3",
    soft: "#FDF9FC",
    primaryText: "#FFFFFF",
    tintBg: "#F6EAF3",
    accentColor: "#D99B26",
    accent: "#D99B26",
    cardBorder: "#E8D4E4",
    border: "#E8D4E4",
    accentText: "#4A2B09",
  },
  beauty: {
    id: "beauty",
    name: "Beauty & Personal Care",
    label: "Beauty & Personal Care",
    badgeTone: "rose",
    primaryColor: "#9C2F55",
    primary: "#9C2F55",
    primaryHover: "#7E2242",
    primaryLight: "#FCEBF1",
    secondaryColor: "#D95F76",
    secondaryTint: "#FDE8EC",
    tertiaryColor: "#F3B7A0",
    tertiaryTint: "#FFF1EB",
    tint: "#FCEBF1",
    soft: "#FEF8FA",
    primaryText: "#FFFFFF",
    tintBg: "#FCEBF1",
    accentColor: "#F3B7A0",
    accent: "#F3B7A0",
    cardBorder: "#F1CFD9",
    border: "#F1CFD9",
    accentText: "#4F182C",
  },
  electronics: {
    id: "electronics",
    name: "Electronics & Appliances",
    label: "Electronics & Appliances",
    badgeTone: "blue",
    primaryColor: "#1D4E89",
    primary: "#1D4E89",
    primaryHover: "#163B68",
    primaryLight: "#E8F0FA",
    secondaryColor: "#0EA5E9",
    secondaryTint: "#E0F2FE",
    tertiaryColor: "#F59E0B",
    tertiaryTint: "#FEF3C7",
    tint: "#E8F0FA",
    soft: "#F6F9FD",
    primaryText: "#FFFFFF",
    tintBg: "#E8F0FA",
    accentColor: "#F59E0B",
    accent: "#F59E0B",
    cardBorder: "#CFE0F3",
    border: "#CFE0F3",
    accentText: "#1E293B",
  },
  home_heavy: {
    id: "home_heavy",
    name: "Home, Appliances & Living",
    label: "Home, Appliances & Living",
    badgeTone: "blue",
    primaryColor: "#1D4E89",
    primary: "#1D4E89",
    primaryHover: "#163B68",
    primaryLight: "#E8F0FA",
    secondaryColor: "#0EA5E9",
    secondaryTint: "#E0F2FE",
    tertiaryColor: "#F59E0B",
    tertiaryTint: "#FEF3C7",
    tint: "#E8F0FA",
    soft: "#F6F9FD",
    primaryText: "#FFFFFF",
    tintBg: "#E8F0FA",
    accentColor: "#F59E0B",
    accent: "#F59E0B",
    cardBorder: "#CFE0F3",
    border: "#CFE0F3",
    accentText: "#1E293B",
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
  skuCode?: string;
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
