import type { Department } from "@/types";

export interface DomainPaletteSpec {
  id: Department;
  name: string;
  shortName: string;
  eyebrow: string;
  heroTitle: string;
  tagline: string;
  href: string;
  primaryName: string;
  primary: string;
  primaryHover: string;
  primaryTint: string;
  softBg: string;
  canvasBg: string;
  bandBg: string;
  railBg: string;
  mediaBg: string;
  cardBg: string;
  cardBorder: string;
  secondaryName: string;
  secondary: string;
  secondaryTint: string;
  tertiaryName: string;
  tertiary: string;
  tertiaryTint: string;
  tertiaryText: string;
  darkSurface: string;
}

export const DOMAIN_COLOR_SETS: Record<Department, DomainPaletteSpec> = {
  food: {
    id: "food",
    name: "Food & Groceries",
    shortName: "Food",
    eyebrow: "Fresh Journey · Farm Graded",
    heroTitle: "Fresh Harvest & Everyday Pantry",
    tagline: "Grade A produce, chilled dairy & staples delivered fresh",
    href: "/category/food",
    primaryName: "Harvest Forest Green",
    primary: "#0B5132",
    primaryHover: "#083D25",
    primaryTint: "#DDF0D6",
    softBg: "#EFF7EC",
    canvasBg: "#DCEFD5",
    bandBg: "#CFE8C6",
    railBg: "#E3F2DD",
    mediaBg: "#E5F3DF",
    cardBg: "#F7FCF5",
    cardBorder: "#B8DBAD",
    secondaryName: "Meadow Emerald",
    secondary: "#10B981",
    secondaryTint: "#D1FAE5",
    tertiaryName: "Citrus Lime",
    tertiary: "#C5E84F",
    tertiaryTint: "#ECF7BE",
    tertiaryText: "#0B3D26",
    darkSurface: "#083D25",
  },
  fashion: {
    id: "fashion",
    name: "Fashion & Apparel",
    shortName: "Fashion",
    eyebrow: "Style Atelier · True-Colour Verified",
    heroTitle: "Curated Wardrobes & Festive Rentals",
    tagline: "Daylight studio photography, size alerts & silk rentals",
    href: "/category/fashion",
    primaryName: "Deep Royal Plum",
    primary: "#6B2E5F",
    primaryHover: "#532149",
    primaryTint: "#EEDAEB",
    softBg: "#F8EFF7",
    canvasBg: "#ECD5E8",
    bandBg: "#E3C3DD",
    railBg: "#F3E2F0",
    mediaBg: "#F4E5F1",
    cardBg: "#FCF7FB",
    cardBorder: "#D9B6D3",
    secondaryName: "Dusty Mauve",
    secondary: "#9C528B",
    secondaryTint: "#F3E6F0",
    tertiaryName: "Champagne Gold",
    tertiary: "#D99B26",
    tertiaryTint: "#FDF4E3",
    tertiaryText: "#4A2B09",
    darkSurface: "#2E1529",
  },
  beauty: {
    id: "beauty",
    name: "Beauty & Personal Care",
    shortName: "Beauty",
    eyebrow: "Beauty Sanctuary · Authorised Batch Proof",
    heroTitle: "Verified Skincare, Makeup & Rituals",
    tagline: "Full INCI transparency, shade previews & cool-slot transit",
    href: "/category/beauty",
    primaryName: "Deep Berry Rose",
    primary: "#9C2F55",
    primaryHover: "#7E2242",
    primaryTint: "#F9D8E4",
    softBg: "#FEF0F5",
    canvasBg: "#F8D7E3",
    bandBg: "#F4C4D5",
    railBg: "#FCE3EC",
    mediaBg: "#FCE6EE",
    cardBg: "#FFF7FA",
    cardBorder: "#ECB5C7",
    secondaryName: "Petal Rose",
    secondary: "#D95F76",
    secondaryTint: "#FDE8EC",
    tertiaryName: "Soft Rose Peach",
    tertiary: "#F3B7A0",
    tertiaryTint: "#FFF1EB",
    tertiaryText: "#4F182C",
    darkSurface: "#3D1221",
  },
  electronics: {
    id: "electronics",
    name: "Electronics & Appliances",
    shortName: "Electronics",
    eyebrow: "Tech Studio · Serial-Linked Warranty",
    heroTitle: "Warrantied Tech & Smart Appliances",
    tagline: "Spec comparison, device trade-in & complimentary pro install",
    href: "/category/electronics",
    primaryName: "Cobalt Tech Blue",
    primary: "#1D4E89",
    primaryHover: "#163B68",
    primaryTint: "#D7E6F9",
    softBg: "#EDF4FD",
    canvasBg: "#D6E5F7",
    bandBg: "#C3D9F4",
    railBg: "#E3EEFB",
    mediaBg: "#E4EFFB",
    cardBg: "#F6FAFF",
    cardBorder: "#ADC9EB",
    secondaryName: "Electric Sky Blue",
    secondary: "#0EA5E9",
    secondaryTint: "#E0F2FE",
    tertiaryName: "Volt Amber",
    tertiary: "#F59E0B",
    tertiaryTint: "#FEF3C7",
    tertiaryText: "#1E293B",
    darkSurface: "#0F1E36",
  },
};

export const DOMAIN_ORDER: Department[] = ["food", "fashion", "beauty", "electronics"];
