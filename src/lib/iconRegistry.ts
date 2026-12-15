/**
 * Icons that page data refers to by name (for example `icon: "Truck"`).
 *
 * Do not `import * as Icons from "lucide-react"` to look names up: that ships every
 * lucide icon (about 500KB of JS) to the page. Add a name here instead when data uses
 * a new one. An unknown name falls back to the caller's default icon.
 */
import {
  Apple, BadgeCheck, BadgePercent, Banknote, Bell, CalendarClock, Check, Droplet, FileText,
  FlaskConical, Gift, Leaf, Package, PackageCheck, PackageSearch, Palette, Plug, RefreshCw,
  RotateCcw, Ruler, ShieldCheck, Shirt, ShoppingBag, SlidersHorizontal, Sparkles, Store, Sun,
  Tag, Target, Truck, Tv, Wrench,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Apple, BadgeCheck, BadgePercent, Banknote, Bell, CalendarClock, Check, Droplet, FileText,
  FlaskConical, Gift, Leaf, Package, PackageCheck, PackageSearch, Palette, Plug, RefreshCw,
  RotateCcw, Ruler, ShieldCheck, Shirt, ShoppingBag, SlidersHorizontal, Sparkles, Store, Sun,
  Tag, Target, Truck, Tv, Wrench,
};

export function iconByName(name: string | undefined, fallback: LucideIcon): LucideIcon {
  return (name && ICONS[name]) || fallback;
}

export type { LucideIcon };
