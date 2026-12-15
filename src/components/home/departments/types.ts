export interface DepartmentShowcaseItem {
  id: "food" | "fashion" | "electronics" | "beauty";
  name: string;
  line1: string;
  line2: string;
  href: string;
  bgColor: string;
  borderColor: string;
  accentColor: string;
  glowColor: string;
  iconBg: string;
  iconType: "basket" | "shirt" | "monitor" | "bottle";
  panelImage: string;
  productImage: string;
  tilt: number;
  startTilt: number;
  entranceDelay: number;
  idleDuration: number;
  idleY: number;
}

export const SHOWCASE_DEPARTMENTS: DepartmentShowcaseItem[] = [
  {
    id: "food",
    name: "Food & Groceries",
    line1: "Food &",
    line2: "Groceries",
    href: "/category/food",
    bgColor: "#E4F3DC",
    borderColor: "#D4E8CD",
    accentColor: "#0B5132",
    glowColor: "rgba(16, 185, 129, 0.25)",
    iconBg: "#10B981",
    iconType: "basket",
    panelImage: "/dept-panel-standalone-1.webp",
    productImage: "/dept-food-hd.webp",
    tilt: -4,
    startTilt: -7,
    entranceDelay: 0.1,
    idleDuration: 6.0,
    idleY: -5,
  },
  {
    id: "fashion",
    name: "Fashion & Apparel",
    line1: "Fashion &",
    line2: "Apparel",
    href: "/category/fashion",
    bgColor: "#F6EAF3",
    borderColor: "#E8D4E4",
    accentColor: "#6B2E5F",
    glowColor: "rgba(156, 82, 139, 0.25)",
    iconBg: "#9C528B",
    iconType: "shirt",
    panelImage: "/dept-panel-standalone-2.webp",
    productImage: "/dept-fashion-hd.webp",
    tilt: -2,
    startTilt: -5,
    entranceDelay: 0.2,
    idleDuration: 7.0,
    idleY: -7,
  },
  {
    id: "electronics",
    name: "Electronics & Appliances",
    line1: "Electronics &",
    line2: "Appliances",
    href: "/category/electronics",
    bgColor: "#E8F0FA",
    borderColor: "#CFE0F3",
    accentColor: "#1D4E89",
    glowColor: "rgba(14, 165, 233, 0.25)",
    iconBg: "#0EA5E9",
    iconType: "monitor",
    panelImage: "/dept-panel-standalone-3.webp",
    productImage: "/dept-electronics-hd.webp",
    tilt: 2,
    startTilt: 5,
    entranceDelay: 0.3,
    idleDuration: 6.5,
    idleY: -6,
  },
  {
    id: "beauty",
    name: "Beauty & Personal Care",
    line1: "Beauty &",
    line2: "Personal Care",
    href: "/category/beauty",
    bgColor: "#FCEBF1",
    borderColor: "#F1CFD9",
    accentColor: "#9C2F55",
    glowColor: "rgba(217, 95, 118, 0.25)",
    iconBg: "#D95F76",
    iconType: "bottle",
    panelImage: "/dept-panel-standalone-4.webp",
    productImage: "/dept-beauty-hd.webp",
    tilt: 4,
    startTilt: 7,
    entranceDelay: 0.4,
    idleDuration: 7.5,
    idleY: -5,
  },
];

